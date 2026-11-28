#!/bin/bash
# usage: par.sh "tag args..." "tag args..." ...   runs fitc.py jobs in parallel, logs to fc_<tag>.log, waits
cd "$(dirname "$0")"
for j in "$@"; do set -- $j; python3 fitc.py "$@" > fc_$1.log 2>&1 & done
wait; for j in "$@"; do :; done
