"""Generate the Hebrew voice-over for the PlanGuard video tour.

Run on a machine with normal internet access:
    python -m pip install edge-tts
    python tour-voice/make_voice.py
Writes tour-voice/out/NN.mp3 (one file per line of narration.txt) in a Microsoft Hebrew neural voice.
"""
import asyncio, pathlib, sys
import edge_tts

HERE = pathlib.Path(__file__).parent
VOICE = sys.argv[1] if len(sys.argv) > 1 else "he-IL-HilaNeural"
OUT = HERE / "out"
OUT.mkdir(exist_ok=True)

async def main():
    for line in (HERE / "narration.txt").read_text(encoding="utf-8").splitlines():
        if "|" not in line:
            continue
        key, text = line.split("|", 1)
        path = OUT / f"{key}.mp3"
        await edge_tts.Communicate(text, VOICE, rate="+0%").save(str(path))
        print("wrote", path, path.stat().st_size)

asyncio.run(main())
