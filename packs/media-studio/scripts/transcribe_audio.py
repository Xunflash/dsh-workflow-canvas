import json
import subprocess
import sys
import numpy as np


def decode_audio_ffmpeg(media_path):
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-threads",
        "0",
        "-i",
        media_path,
        "-f",
        "f32le",
        "-acodec",
        "pcm_f32le",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-loglevel",
        "error",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def main():
    if len(sys.argv) < 2:
        sys.stdout.write(json.dumps({"ok": False, "error": "missing-media-path", "segments": [], "text": ""}) + "\n")
        return
    media_path = sys.argv[1]
    model_name = sys.argv[2] if len(sys.argv) >= 3 and sys.argv[2].strip() else "small"
    prompt_hint = sys.argv[3] if len(sys.argv) >= 4 and sys.argv[3].strip() else "以下是清晰普通话对白。"
    try:
        audio = decode_audio_ffmpeg(media_path)
        duration = round(float(len(audio)) / 16000.0, 3)
        if len(audio) < 800:
            sys.stdout.write(json.dumps({"ok": True, "language": "zh", "duration": duration, "text": "", "segments": []}, ensure_ascii=False) + "\n")
            return
        from faster_whisper import WhisperModel
        model = WhisperModel(model_name, device="cpu", compute_type="int8")
        raw_segments, info = model.transcribe(
            audio,
            language="zh",
            vad_filter=True,
            word_timestamps=True,
            condition_on_previous_text=False,
            initial_prompt=prompt_hint,
        )
        segments = []
        texts = []
        for seg in raw_segments:
            seg_text = (seg.text or "").strip()
            if not seg_text:
                continue
            words = []
            for w in getattr(seg, "words", None) or []:
                word_text = (getattr(w, "word", "") or "").strip()
                if not word_text:
                    continue
                words.append({
                    "start": round(float(w.start), 3),
                    "end": round(float(w.end), 3),
                    "word": word_text,
                })
            segments.append({
                "start": round(float(seg.start), 3),
                "end": round(float(seg.end), 3),
                "text": seg_text,
                "words": words,
            })
            texts.append(seg_text)
        sys.stdout.write(json.dumps({
            "ok": True,
            "language": getattr(info, "language", "zh"),
            "duration": duration,
            "text": " ".join(texts).strip(),
            "segments": segments,
        }, ensure_ascii=False) + "\n")
    except Exception as exc:
        sys.stdout.write(json.dumps({
            "ok": False,
            "error": str(exc)[:300],
            "segments": [],
            "text": "",
        }, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
