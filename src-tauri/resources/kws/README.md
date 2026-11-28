# Keyword-spotting model

Source: [`sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01`](https://github.com/k2-fsa/sherpa-onnx/releases/tag/kws-models)
(k2-fsa/sherpa-onnx), licensed Apache License 2.0. Zipformer transducer, 3.3M
params, trained on GigaSpeech (English, 10,000 hours). `encoder.onnx`/`decoder.onnx`/`joiner.onnx`
are the `epoch-12-avg-2-chunk-16-left-64.int8.onnx` files from that release;
`tokens.txt` is unmodified from the same release. All three must come from the
same release variant — an earlier bundle mixed the `-mobile` release's encoder
with this release's decoder/joiner, which crashed the whole app (native ONNX
Reshape abort, uncatchable across FFI) on the first decode. Verify any swap
with `cargo run --example kws_repro` before shipping.

`keywords.txt` is **not** from upstream — it's ExileCompass's own compass
phrase list, generated from `keywords_raw.txt` (committed here; ids must match
`voice.rs`'s `PHRASES`) via the official conversion tool. Multiple spoken forms
may map to one `@id` (e.g. "spirit gem"/"spirit gems"). Each line's
`@display` name is deliberately the same lowercase id used everywhere else in
the app (`voice.rs`'s `PHRASES`, the frontend dispatch table) — `result.keyword`
from `KeywordSpotter::get_result()` comes back as exactly that string, so
there's no separate translation table to keep in sync:

```
uvx --with click --with sentencepiece --with pypinyin --from sherpa-onnx sherpa-onnx-cli text2token \
  --tokens tokens.txt --tokens-type bpe --bpe-model <bpe.model from the same release> \
  keywords_raw.txt keywords.txt
```

Re-run that (with an updated `keywords_raw.txt`) any time the phrase set
changes — `bpe.model` itself isn't bundled here since it's only needed for
that one-time offline generation step, not at runtime. A spoken form whose
every word is already a whole token in `tokens.txt` (e.g. `▁FIND`) can be
added to `keywords.txt` by hand without the tool.

## Checking recognition offline

`tools/kws-eval/synth.ps1` renders every line of `keywords_raw.txt` (plus a
few decoy sentences) to WAV with the Windows voices, and
`cargo run --release --example kws_eval -- <wav dir>` feeds them through the
app's real spotter config and capture-side DSP (`audio.rs`), reporting hits
per phrase, wrong-phrase detections and false alarms. Synthetic speech is not
a microphone, but it catches phrases the model systematically can't hear and
any regression in the DSP. Run it after editing the keyword files or touching
`audio.rs`/`voice.rs`; `--keywords <file>`, `--paths <n>` and
`--threshold <f>` let you A/B a change without editing the bundled files.

What it has shown so far (two voices, 126 phrase clips, 24 decoys):

- `max_active_paths` 4 → 8 took recognition from 115/126 to 120/126 with no
  false alarms and no measurable decode-speed cost, which is why `voice.rs`
  runs 8. Sherpa's default of 4 is sized for a couple of short wake words.
- Per-keyword boosts (`:1.5`/`:2.0` on the longer phrases, which the sherpa
  docs suggest for hard-to-trigger keywords) made things *worse* here
  (117/126): boosted long phrases crowd short ones like "compass build" out
  of the beam. Don't add them without re-measuring.
- Feeding 48 kHz audio through the resampler gives the same result as native
  16 kHz clips, so the capture path itself isn't costing recognition.
- "compass stash"/"compass regex" are the weakest phrases (1/4); "compass
  find" (2/2) was added as another spoken form for the same tab.

Sep 2026, three voices (David, Zira, Mark), 255 phrase clips, 36 decoys:
250/255, no wrong-phrase detections, no false alarms.

- "compass belt" fired `build` for 2 of 3 voices at every threshold from
  0.10 to 0.45 — the only wrong-command match in the set, and one no
  sensitivity setting could fix. "compass build" was replaced by "compass show
  build"/"compass open build"; belt is now 3/3. "compass regex" (0/3) was
  replaced by "compass search"/"compass stash search" (3/3 each). Rewording
  fixes a confusable pair; the threshold slider doesn't.
- "compass copy regex" is still weak (1/3); "compass copy search" (3/3) is
  the documented form.
- Near-homophones fire as expected ("compass nest" → next, "compass bell" →
  belt); decoy chat without "compass" never fires.

Nov 2026, two voices (David, Zira; Mark not installed on that machine), 170
phrase clips, 24 decoys: 165/170, no wrong-phrase detections, no false alarms,
at both 16 and 48 kHz. sherpa-onnx 1.13.8 and 2.0.3 gave the same result for
every phrase, at the same decode speed (~68x realtime at 16 kHz). The misses
are David saying "compass amulet", "compass read amulet", "compass stash" and
"compass copy regex", and Zira saying "compass copy regex".

Keep one rule when adding phrases: no phrase may be another id's complete
phrase followed by more words ("compass next" + "compass next tree"; "compass
stash" + "compass stash search" is fine, both are `@stash`). The spotter
confirms a keyword after only `NUM_TRAILING_BLANKS` (~120 ms) of blank frames,
which a normal gap between words can supply, so the short phrase would risk
firing first. That is why the tree commands are "compass change tree"/"compass
previous tree".
