#!/data/data/com.termux/files/usr/bin/sh
# Termux:Boot starts this when the phone turns on (copy to ~/.termux/boot/).
termux-wake-lock
cd ~/cs2 && while true; do node cs2-reader.mjs >> log.txt 2>&1; sleep 60; done
