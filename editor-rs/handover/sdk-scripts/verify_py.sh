#!/bin/sh
# Python verification, run as ONE locked command.
S=/private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/scratchpad/sdk
R=/Users/ardivaba/workspace/agpu/editor-rs
cd $R
echo "== manifest check"; PYTHONPATH=$R/sdk/python python3 -m agpu manifest sdk/python/tests/project/Editor/python/pack-source >/dev/null; echo "exit $?"
echo "== sdk tests"; python3 sdk/python/tests/test_sdk.py 2>&1 | tail -4
echo "== assets conformance pack-source"; target/debug/agpu-assets conformance sdk/python/tests/project/Editor/python/pack-source 2>&1 | tail -45
echo "== bus conformance hello-python"; target/debug/agpu-bus conformance hosts/python/demo/hello-python 2>&1 | tail -22
echo "== driver python"; python3 hosts/python/tests/driver.py --eco python 2>&1 | tail -6
echo "== play components"
P=$S/play-py; rm -rf $P; mkdir -p $P/Editor/python
cp /Users/ardivaba/workspace/agpu/examples/polyglot-editor/scene.json $P/
cp -R hosts/python/demo/hello-python $P/Editor/python/
ln -s $R/hosts/python/demo/.venv $P/Editor/python/.venv
target/debug/agpu-bus play $P 'hello-python/main/entities:select:2' wait:300 show 2>&1 | tail -60
