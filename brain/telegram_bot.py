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

import httpx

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
        for n in done.get("noviji_izvori", []):
            lines.append(f"⚠️ Postoji noviji izvor: {n['doc']}. Proveri da li menja odgovor.")
    return "\n".join(lines)[:MAX_LEN]


def format_brief(b: dict) -> str:
    out = [f"Brifing za {b['datum']}", "", "Prvo ovo:"] + [f"• {p}" for p in b["prioriteti"]]
    if b["dogadjaji"]:
        out += ["", "Kalendar:"] + [f"• {'danas' if e['datum'] == b['datum'] else 'sutra'} {e['od']} {e['naslov']}" for e in b["dogadjaji"]]
    return "\n".join(out)[:MAX_LEN]


HELP = "Pitaj me bilo šta o firmi (procedure, rokovi, projekti). /brifing daje pregled za danas."


class Bot:
    def __init__(self, brain: Brain, users: dict[int, str], log: gaps.QuestionLog, today: Callable):
        self.brain, self.users, self.log, self.today = brain, users, log, today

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
        if text.startswith("/brifing"):
            return [(chat, format_brief(briefing.build(self.brain, role, self.today())))]
        if text.startswith("/izvestaj"):
            if role != "uprava":
                return [(chat, "Nedeljni izveštaj vidi samo uprava.")]
            return [(chat, report.to_markdown(report.weekly(self.brain, self.log, self.today()))[:MAX_LEN])]
        if text.startswith("/"):
            return [(chat, HELP)]
        tokens, done = [], {}
        for kind, payload in self.brain.ask(text[:1000], role, today=self.today()):
            if kind == "token":
                tokens.append(payload)
            elif kind == "done":
                done = payload
        self.log.record(text[:1000], role, done.get("answered", False), [s["doc"] for s in done.get("sources", [])])
        return [(chat, format_answer("".join(tokens), done))]


def run() -> None:  # pragma: no cover - network loop
    from .api import DATA, today
    from .mcp_server import brain as build_brain

    token = os.environ["TELEGRAM_TOKEN"]
    users = parse_users(os.getenv("MOZAK_TELEGRAM_KORISNICI", ""))
    if not users:
        print("Upozorenje: MOZAK_TELEGRAM_KORISNICI je prazan, bot će svima vraćati samo njihov chat id.")
    bot = Bot(build_brain(), users, gaps.QuestionLog(os.path.join(DATA, "pitanja.jsonl")), today)
    api, offset = f"https://api.telegram.org/bot{token}", 0
    with httpx.Client(timeout=40) as http:
        while True:
            try:
                r = http.get(f"{api}/getUpdates", params={"timeout": 30, "offset": offset})
                for upd in r.json().get("result", []):
                    offset = upd["update_id"] + 1
                    for chat, reply in bot.handle(upd):
                        http.post(f"{api}/sendMessage", json={"chat_id": chat, "text": reply})
            except (httpx.HTTPError, ValueError) as e:
                print("Telegram greška:", e)
                time.sleep(5)


if __name__ == "__main__":
    run()
