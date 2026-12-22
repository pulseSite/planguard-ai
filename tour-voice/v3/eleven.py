"""Hebrew voice-over with ElevenLabs (model eleven_v3, language "he").

The key is read from the ELEVENLABS_API_KEY environment variable (user level on Windows) and is never printed.

    python tour-voice/v3/eleven.py voices                       # Hebrew-capable voices on the account
    python tour-voice/v3/eleven.py samples VOICE_ID [VOICE_ID…] # 4 hard lines -> samples/eleven-<name>-NN.mp3
    python tour-voice/v3/eleven.py full VOICE_ID                # all 24 lines -> out-eleven/NN.mp3
    python tour-voice/v3/eleven.py fix VOICE_ID                 # only the lines in eleven_fixes.txt

Plain text (no niqqud) is sent by default; add --niqqud to send the vowelled text instead.
"""
import json, os, pathlib, sys, urllib.request

HERE = pathlib.Path(__file__).parent
API = "https://api.elevenlabs.io/v1"


def key():
    k = os.environ.get("ELEVENLABS_API_KEY")
    if not k and os.name == "nt":
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as h:
                k = winreg.QueryValueEx(h, "ELEVENLABS_API_KEY")[0]
        except OSError:
            pass
    if not k:
        sys.exit("ELEVENLABS_API_KEY is not set")
    return k


def call(path, body=None):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body else None,
                                 headers={"xi-api-key": key(), "Content-Type": "application/json", "Accept": "*/*"},
                                 method="POST" if body else "GET")
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def lines(path):
    out = []
    for l in path.read_text(encoding="utf-8").splitlines():
        if l and not l.startswith("#"):
            k, plain, vowelled = l.split("|", 2)
            out.append((k, plain.replace("PDF", "פי די אף").replace("Ctrl ו-K", "קונטרול וקיי"), vowelled))
    return out


def tts(voice, text, dest):
    body = {"text": text, "model_id": "eleven_v3", "language_code": "he",
            "voice_settings": {"stability": 0.5, "similarity_boost": 0.8}}
    dest.write_bytes(call(f"/text-to-speech/{voice}?output_format=mp3_44100_128", body))
    print("wrote", dest.name, dest.stat().st_size)


def main():
    cmd, args = sys.argv[1], [a for a in sys.argv[2:] if not a.startswith("--")]
    nik = "--niqqud" in sys.argv
    if cmd == "voices":
        for v in json.loads(call("/voices"))["voices"]:
            langs = [x.get("language") for x in (v.get("verified_languages") or [])]
            print(v["voice_id"], "|", v["name"], "|", v.get("labels", {}), "|", langs)
        return
    if cmd == "samples":
        out = HERE / "samples"
        for voice in args:
            name = json.loads(call(f"/voices/{voice}"))["name"].split()[0].lower()
            for k, plain, vowelled in lines(out / "sample_lines.txt"):
                tts(voice, vowelled if nik else plain, out / f"eleven-{name}{'-nik' if nik else ''}-{k}.mp3")
        return
    if cmd == "fix":  # re-record only the lines in eleven_fixes.txt (NN|text), over out-eleven/NN.mp3
        out = HERE / "out-eleven"
        for l in (HERE / "eleven_fixes.txt").read_text(encoding="utf-8").splitlines():
            if l and not l.startswith("#"):
                k, text = l.split("|", 1)
                tts(args[0], text, out / f"{k}.mp3")
        return
    if cmd == "full":
        out = HERE / "out-eleven"
        out.mkdir(exist_ok=True)
        for k, plain, vowelled in lines(HERE / "narration.txt"):
            tts(args[0], vowelled if nik else plain, out / f"{k}.mp3")


main()
