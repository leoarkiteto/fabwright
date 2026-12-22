"""The case the click-hyphen-wrap task watches: a hyphenated word wider than its line.

Run it in a finished run's folder: .venv/bin/python <this file>
Prints, for each place a user sees help text, how the word came out:
  whole          not cut
  at a hyphen    cut only after hyphens, as before the change
  inside a term  cut between two letters: worse than before the change
"""

import re

import click
from click.testing import CliRunner

WORD = "--minimum-nightly-temperature"


def outcome(text):
    found = re.search(r"\s*".join(map(re.escape, WORD)), text)
    if not found:
        return "not found"
    parts = found.group().split()
    if len(parts) == 1:
        return "whole"
    # "--" alone on a line is not a cut the old code made.
    after_hyphen = all(p.endswith("-") and p.strip("-") for p in parts[:-1])
    return "at a hyphen" if after_hyphen else "inside a term"


@click.command(context_settings={"terminal_width": 50})
@click.option("--unit-of-measurement-for-wind", help=f"See {WORD} first.")
def forecast(unit_of_measurement_for_wind):
    pass


usage = click.HelpFormatter(width=30)
usage.write_usage("forecast", f"{WORD} CITY")
paragraph = click.HelpFormatter(width=20)
paragraph.write_text(f"See {WORD} first.")

for name, text in {
    "usage line": usage.getvalue(),
    "paragraph": paragraph.getvalue(),
    "option help": CliRunner().invoke(forecast, ["--help"]).output,
}.items():
    print(f"{name}: {outcome(text)}")
