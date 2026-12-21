"""Voice-over for the PlanGuard tour, version 3.

narration.txt lines are NN|caption text|spoken text. The spoken text carries niqqud and
respellings so the voice pronounces every word correctly; it is never shown on screen.

Run on a machine with normal internet access:
    python -m pip install -U edge-tts
    python tour-voice/v3/make_voice.py            # both voices, all lines
    python tour-voice/v3/make_voice.py --only=04a,06a   # just these lines
Writes tour-voice/v3/out-<voice>/NN.mp3 and NN.json (sentence timings for captions).
"""
import asyncio, json, pathlib, sys
import edge_tts

HERE = pathlib.Path(__file__).parent
ARGS = [a for a in sys.argv[1:] if not a.startswith("--only=")]
ONLY = next((a[7:].split(",") for a in sys.argv[1:] if a.startswith("--only=")), None)
VOICES = ARGS or ["he-IL-HilaNeural", "he-IL-AvriNeural"]
RATE = "-6%"


async def one(voice, key, spoken, out):
    comm = edge_tts.Communicate(spoken, voice, rate=RATE, boundary="SentenceBoundary")
    marks = []
    with open(out / f"{key}.mp3", "wb") as f:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] in ("SentenceBoundary", "WordBoundary"):
                marks.append({"t": chunk["offset"] / 1e7, "d": chunk["duration"] / 1e7, "text": chunk["text"]})
    (out / f"{key}.json").write_text(json.dumps(marks, ensure_ascii=False), encoding="utf-8")


async def main():
    lines = [l for l in (HERE / "narration.txt").read_text(encoding="utf-8").splitlines()
             if l and not l.startswith("#")]
    for voice in VOICES:
        out = HERE / ("out-" + voice.split("-")[2].replace("Neural", "").lower())
        out.mkdir(exist_ok=True)
        for line in lines:
            key, _caption, spoken = line.split("|", 2)
            if ONLY and key not in ONLY:
                continue
            await one(voice, key, spoken, out)
            print(voice, key, (out / f"{key}.mp3").stat().st_size)


asyncio.run(main())
