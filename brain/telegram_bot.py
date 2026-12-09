"""Telegram bot for people in the field: ask from the phone, get the briefing with /brifing.

    TELEGRAM_TOKEN=... MOZAK_TELEGRAM_KORISNICI="123456:teren,987654:uprava" .venv/bin/python -m brain.telegram_bot

Access is an allow-list of chat ids -> role, set by whoever runs the bot. An unknown chat only gets
its own id back (so management can add it); it never reaches company data.
"""
from __future__ import annotations

import os
import re
import time
from typing import Callable

import logging

import httpx
from app.providers import LLMError  # DocuMind

from . import briefing, gaps, report
from . import sources as src
from .core import Brain

MAX_LEN = 3500  # Telegram limit is 4096; keep room for the source list


def parse_users(spec: str) -> dict[int, str]:
    users = {}
    for part in (spec or "").split(","):
        if ":" not in part:
            continue
        chat, role = (x.strip() for x in part.split(":", 1))
        if chat.lstrip("-").isdigit() and role in src.ROLES:
            users[int(chat)] = role
    return users


def format_answer(text: str, done: dict) -> str:
    lines = [text.strip()]
    if done.get("answered"):
        srcs = done.get("sources", [])
        cited = {int(n) for n in re.findall(r"\[(\d+)\]", text)}
        shown = [s for s in srcs if s["n"] in cited] or srcs[:2]
        lines.append("")
        lines += [f"[{s['n']}] {s['doc']}" + (f" ({s['datum']})" if s.get("datum") else "") + (" ⚠️ zastarelo" if s.get("zastarelo") else "") for s in shown]
        if done.get("ko_zna"):
            lines.append("Ko zna više: " + ", ".join(p["ime"] for p in done["ko_zna"]))
        for n in done.get("noviji_izvori", []):
            lines.append(f"⚠️ Postoji noviji izvor: {n['doc']}. Proveri da li menja odgovor.")
    return "\n".join(lines)[:MAX_LEN]


def format_brief(b: dict) -> str:
    out = [f"Brifing za {b['datum']}", "", "Prvo ovo:"] + [f"• {p}" for p in b["prioriteti"]]
    if b["dogadjaji"]:
        out += ["", "Kalendar:"] + [f"• {'danas' if e['datum'] == b['datum'] else 'sutra'} {e['od']} {e['naslov']}" for e in b["dogadjaji"]]
    return "\n".join(out)[:MAX_LEN]


HELP = ("Pitaj me bilo šta o firmi (procedure, rokovi, projekti). /brifing daje pregled za danas. "
        "Jutarnji brifing stiže sam; /bez_brifinga ga isključuje, /sa_brifingom ponovo uključuje.")


class Bot:
    def __init__(self, brain: Brain, users: dict[int, str], log: gaps.QuestionLog, today: Callable,
                 state_path: str | None = None, brief_time: str = "07:00"):
        self.brain, self.users, self.log, self.today = brain, users, log, today
        self.state_path, self.brief_time = state_path, brief_time
        self.state = self._load()  # {"bez_brifinga": [chat ids], "poslato": {chat id: "YYYY-MM-DD"}}

    def _load(self) -> dict:
        import json

        if self.state_path and os.path.exists(self.state_path):
            with open(self.state_path, encoding="utf-8") as f:
                return json.load(f)
        return {"bez_brifinga": [], "poslato": {}}

    def _save(self) -> None:
        import json

        if self.state_path:
            tmp = self.state_path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.state, f)
            os.replace(tmp, self.state_path)

    def due_briefs(self, now) -> list[tuple[int, str]]:
        """Morning briefing once per day per allowed chat, at or after brief_time (local time)."""
        if now.strftime("%H:%M") < self.brief_time:
            return []
        day, out = now.date().isoformat(), []
        for chat, role in self.users.items():
            if chat in self.state["bez_brifinga"] or self.state["poslato"].get(str(chat)) == day:
                continue
            out.append((chat, "Dobro jutro. " + format_brief(briefing.build(self.brain, role, self.today()))))
            self.state["poslato"][str(chat)] = day
        if out:
            self._save()
        return out

    def handle(self, update: dict) -> list[tuple[int, str]]:
        msg = update.get("message") or {}
        chat = (msg.get("chat") or {}).get("id")
        text = (msg.get("text") or "").strip()
        if chat is None or not text:
            return []
        role = self.users.get(chat)
        if role is None:
            return [(chat, f"Nemaš pristup. Pošalji upravi ovaj broj da te dodaju: {chat}")]
        if text in ("/start", "/pomoc", "/help"):
            return [(chat, f"Uloga: {src.ROLE_LABELS[role]}. {HELP}")]
        if text.startswith("/bez_brifinga") or text.startswith("/sa_brifingom"):
            off = text.startswith("/bez_brifinga")
            ids = set(self.state["bez_brifinga"])
            ids = ids | {chat} if off else ids - {chat}
            self.state["bez_brifinga"] = sorted(ids)
            self._save()
            return [(chat, "Jutarnji brifing je isključen." if off else "Jutarnji brifing je uključen.")]
        if text.startswith("/brifing"):
            return [(chat, format_brief(briefing.build(self.brain, role, self.today())))]
        if text.startswith("/izvestaj"):
            if role != "uprava":
                return [(chat, "Nedeljni izveštaj vidi samo uprava.")]
            return [(chat, report.to_markdown(report.weekly(self.brain, self.log, self.today()))[:MAX_LEN])]
        if text.startswith("/"):
            return [(chat, HELP)]
        tokens, done = [], {}
        try:
            for kind, payload in self.brain.ask(text[:1000], role, today=self.today()):
                if kind == "token":
                    tokens.append(payload)
                elif kind == "done":
                    done = payload
        except LLMError:  # the bot keeps running; an outage is not logged as a knowledge gap
            logging.getLogger("mozak").exception("bot: model nije odgovorio")
            return [(chat, OUTAGE)]
        self.log.record(text[:1000], role, done.get("answered", False), [s["doc"] for s in done.get("sources", [])])
        return [(chat, format_answer("".join(tokens), done))]


OUTAGE = "Model trenutno ne odgovara. Pokušaj ponovo za par minuta."


def run() -> None:  # pragma: no cover - network loop
    from .api import DATA, today
    from .mcp_server import brain as build_brain

    token = os.environ["TELEGRAM_TOKEN"]
    users = parse_users(os.getenv("MOZAK_TELEGRAM_KORISNICI", ""))
    if not users:
        print("Upozorenje: MOZAK_TELEGRAM_KORISNICI je prazan, bot će svima vraćati samo njihov chat id.")
    from datetime import datetime

    bot = Bot(build_brain(), users, gaps.QuestionLog(os.path.join(DATA, "pitanja.jsonl")), today,
              state_path=os.path.join(DATA, "telegram.json"), brief_time=os.getenv("MOZAK_BRIFING_VREME", "07:00"))
    api, offset = f"https://api.telegram.org/bot{token}", 0
    with httpx.Client(timeout=40) as http:
        while True:
            try:
                r = http.get(f"{api}/getUpdates", params={"timeout": 30, "offset": offset})
                for chat, reply in bot.due_briefs(datetime.now()):
                    http.post(f"{api}/sendMessage", json={"chat_id": chat, "text": reply})
                for upd in r.json().get("result", []):
                    offset = upd["update_id"] + 1
                    for chat, reply in bot.handle(upd):
                        http.post(f"{api}/sendMessage", json={"chat_id": chat, "text": reply})
            except (httpx.HTTPError, ValueError) as e:
                print("Telegram greška:", e)
                time.sleep(5)


if __name__ == "__main__":
    run()
