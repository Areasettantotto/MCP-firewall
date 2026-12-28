#!/bin/bash
# Keep the old command, always use the isolated launcher.
exec bash "$(dirname "$0")/validate-rc43.sh"
