#!/bin/bash
# The id of the sources the QNX binaries are built from (qnx/, core/, sim/): scripts/build-qnx.sh writes it next to the
# binaries (SOURCE), scripts/deploy-qnx.sh refuses binaries built from other sources. A deploy of a stale build-qnx/
# recorded the 12 Nov device runs on an older guardian than the commit they were labelled with.
cd "$(dirname "$0")/.." && cat qnx/*.cpp qnx/*.hpp core/*.hpp sim/*.hpp | sha256sum | cut -c1-16
