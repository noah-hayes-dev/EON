import sys

if sys.version_info < (3, 10):
    sys.exit("EON needs Python 3.10 or newer; this is %d.%d.%d. On Debian or Ubuntu, `sudo apt install python3.10`; on macOS, `brew install python@3.10`." % tuple(sys.version_info[:3]))

from .cli import main

sys.exit(main())
