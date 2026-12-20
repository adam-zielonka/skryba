"""Przepisuje nagranie na tekst (polski) i wypisuje go na standardowe wyjście."""
import os
import sys

from faster_whisper import WhisperModel

MODEL = os.environ.get("SKRYBA_WHISPER_MODEL", "/opt/skryba/whisper/models/large-v3-turbo")
THREADS = int(os.environ.get("SKRYBA_WHISPER_THREADS", "2"))
LANGUAGE = os.environ.get("SKRYBA_WHISPER_LANGUAGE", "pl")

model = WhisperModel(MODEL, device="cpu", compute_type="int8", cpu_threads=THREADS, local_files_only=True)
segments, _ = model.transcribe(sys.argv[1], language=LANGUAGE, beam_size=5, vad_filter=True)

paragraphs: list[list[str]] = [[]]
previous_end = None
for segment in segments:
    text = segment.text.strip()
    if not text:
        continue
    # Dłuższa pauza w mowie to nowy akapit.
    if previous_end is not None and segment.start - previous_end >= 2.0 and paragraphs[-1]:
        paragraphs.append([])
    paragraphs[-1].append(text)
    previous_end = segment.end
print("\n\n".join(" ".join(p) for p in paragraphs if p))
