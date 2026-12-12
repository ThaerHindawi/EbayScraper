#!/usr/bin/env bash
# Stops the eBay scraper and removes it from login startup. Your data (ebay.db) is kept.
set -euo pipefail

LABEL="com.ebayscraper.server"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$PLIST"
echo "Removed. The app will no longer start automatically (ebay.db and the project folder were not touched)."
