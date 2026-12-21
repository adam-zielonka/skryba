"""Przepisuje nagranie na tekst (polski) i wypisuje go na standardowe wyjście."""
import os
import sys

from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio
from faster_whisper.vad import VadOptions, get_speech_timestamps

MODEL = os.environ.get("SKRYBA_WHISPER_MODEL", "/opt/skryba/whisper/models/large-v3-turbo")
THREADS = int(os.environ.get("SKRYBA_WHISPER_THREADS", "2"))
LANGUAGE = os.environ.get("SKRYBA_WHISPER_LANGUAGE", "pl")
RATE = 16000

audio = decode_audio(sys.argv[1], sampling_rate=RATE)
duration = len(audio) / RATE
spoken = sum(part["end"] - part["start"] for part in get_speech_timestamps(audio, VadOptions())) / RATE

model = WhisperModel(MODEL, device="cpu", compute_type="int8", cpu_threads=THREADS, local_files_only=True)
if duration > 20 and spoken < 0.5 * duration:
    # Filtr ciszy słyszy mowę w mniej niż połowie nagrania. Tak wygląda nagranie szeptane albo
    # bardzo ciche: filtr wyciąłby większość słów, więc Whisper dostaje całość. Bez kontekstu
    # poprzednich zdań i z pomijaniem ciszy, żeby w pustych miejscach nie dopowiadał i się nie zapętlał.
    segments, _ = model.transcribe(
        audio,
        language=LANGUAGE,
        beam_size=5,
        vad_filter=False,
        condition_on_previous_text=False,
        word_timestamps=True,
        hallucination_silence_threshold=2.0,
    )
else:
    segments, _ = model.transcribe(audio, language=LANGUAGE, beam_size=5, vad_filter=True)

paragraphs: list[list[str]] = [[]]
previous_end = None
previous_text = None
for segment in segments:
    text = segment.text.strip()
    # To samo zdanie drugi raz z rzędu to zapętlenie modelu, nie mowa.
    if not text or text.lower() == previous_text:
        continue
    previous_text = text.lower()
    # Dłuższa pauza w mowie to nowy akapit.
    if previous_end is not None and segment.start - previous_end >= 2.0 and paragraphs[-1]:
        paragraphs.append([])
    paragraphs[-1].append(text)
    previous_end = segment.end
print("\n\n".join(" ".join(p) for p in paragraphs if p))
