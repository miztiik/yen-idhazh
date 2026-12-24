"""Where does an idhazh command install its text-free crash printer?"""

from idhazh.event_lines import install_crash_printer as install
from idhazh.event_lines import print_trace as print_trace

__all__ = ["install", "print_trace"]
