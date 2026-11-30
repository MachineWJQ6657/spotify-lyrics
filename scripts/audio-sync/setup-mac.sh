#!/bin/sh
# macOS: sets up the Python that listening calibration runs its recogniser with.
#
#   sh scripts/audio-sync/setup-mac.sh [folder]
#
# The folder is where Syllable looks on a Mac: ~/Library/Application Support/Syllable/audio-sync by default (an
# installed app is replaced as a whole by an update, so nothing of this lives inside it). Afterwards it holds
#
#   ctc-runtime/                  a Python environment with numpy and onnxruntime (fetched from PyPI by this script)
#   romajiasr-v1.0.0/unpacked/    the model: model.onnx, model.with-logits.onnx, phoneme_vocab.json
#
# The model is not in the repository and this script does not fetch it. Copy the folder romajiasr-v1.0.0 from
# .tools/audio-sync on the Windows machine. The app checks the files' sizes and the recogniser their SHA-256
# (scripts/audio-sync/romaji-ctc-runner.py) before anything is loaded.
set -eu
root=${1:-"$HOME/Library/Application Support/Syllable/audio-sync"}
python=${PYTHON:-python3}
mkdir -p "$root"
if [ ! -x "$root/ctc-runtime/bin/python3" ]; then "$python" -m venv "$root/ctc-runtime"; fi
"$root/ctc-runtime/bin/python3" -m pip install --quiet --upgrade pip
"$root/ctc-runtime/bin/python3" -m pip install --quiet numpy onnxruntime
"$root/ctc-runtime/bin/python3" -c 'import numpy, onnxruntime; print("numpy", numpy.__version__, "onnxruntime", onnxruntime.__version__)'
model="$root/romajiasr-v1.0.0/unpacked"
for name in model.onnx model.with-logits.onnx phoneme_vocab.json; do
  if [ -f "$model/$name" ]; then echo "found    $name"; else echo "missing  $name   (copy it to $model)"; fi
done
