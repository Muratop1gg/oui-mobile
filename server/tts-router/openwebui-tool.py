"""
title: Voice for reading aloud
description: Lets the model list the Chatterbox voices and switch the voice (and how expressive it is) used to read replies aloud. Needs tts-router from OUI Mobile.
author: OUI Mobile
version: 0.1.0
license: MIT
"""

import json
import urllib.error
import urllib.parse
import urllib.request

from pydantic import BaseModel, Field


class Tools:
    class Valves(BaseModel):
        router_url: str = Field(
            default="http://tts-router:4124",
            description="Address of tts-router as seen from the Open WebUI container",
        )

    def __init__(self):
        self.valves = self.Valves()

    def _call(self, method: str, path: str, body: dict | None = None) -> dict:
        url = self.valves.router_url.rstrip("/") + path
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            url, data=data, method=method, headers={"Content-Type": "application/json"}
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                return json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            try:
                detail = json.loads(e.read()).get("detail")
            except Exception:
                detail = None
            return {"error": detail or f"HTTP {e.code}"}
        except Exception as e:
            return {"error": f"tts-router unreachable at {url}: {e}"}

    def list_voices(self, __user__: dict = {}) -> str:
        """
        List the voices that can read replies aloud: name, language, and which voice is chosen now for each language.
        Use it before switching the voice, or when the user asks which voices there are.
        """
        user = urllib.parse.quote(str(__user__.get("id", "")))
        return json.dumps(self._call("GET", f"/voices?user={user}"), ensure_ascii=False)

    def set_voice(self, voice: str, __user__: dict = {}) -> str:
        """
        Switch the voice that reads replies aloud. The voice is used for replies in its own language; replies in other languages keep their own voice.
        Tell the user the new voice is used from the next reply on.
        :param voice: Voice name from list_voices, or "auto" to go back to the default voices.
        """
        return json.dumps(
            self._call("POST", "/select", {"user": __user__.get("id"), "voice": voice}),
            ensure_ascii=False,
        )

    def set_expressiveness(self, level: float, __user__: dict = {}) -> str:
        """
        Change how expressive the reading voice is.
        :param level: 0.3 calm and even, 0.5 normal, 0.7-0.8 lively and expressive, 1.0-1.5 very dramatic. Allowed 0.25-2.
        """
        return json.dumps(
            self._call("POST", "/select", {"user": __user__.get("id"), "exaggeration": level}),
            ensure_ascii=False,
        )
