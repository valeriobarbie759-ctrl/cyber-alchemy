# Third-Party Notices

This project does not bundle Python environments, AI model weights, or FFmpeg binaries.
The following third-party components are used or referenced:

## Bundled in Repository

### JSZip v3.10.1 (`src/jszip.min.js`)
- Copyright (c) 2009-2016 Stuart Knightley
- License: Dual licensed under the MIT License or GPLv3
- Source: https://github.com/Stuk/jszip
- Bundles:
  - **pako** — MIT License (https://github.com/nodeca/pako)
  - **lie** — MIT License (https://github.com/calvinmetcalf/lie)
  - **setimmediate / immediate** — MIT License (https://github.com/YuzuJS/setImmediate)

## Installed at Runtime (Not Bundled)

- **sherpa-onnx** — Apache-2.0 License (https://github.com/k2-fsa/sherpa-onnx)
- **NumPy** — BSD-3-Clause License (https://github.com/numpy/numpy)
- **Requests** — Apache-2.0 License (https://github.com/psf/requests)
- **SenseVoice-Small (INT8 model)** — Downloaded on first run from `k2-fsa/sherpa-onnx` releases; subject to the upstream model license (FunASR / Alibaba DAMO Academy).
- **FFmpeg** — User-installed external CLI tool (LGPL/GPL depending on the user's build).
- **uv** — User-installed external Python package manager (Apache-2.0 / MIT).

> Note: Before public release, verify exact license texts for any redistributed binaries and add this project's own `LICENSE` file.
