"""Small interactive chatbot CLI.

This script provides a tiny example chatbot with a proper entry point.
Run with -h/--help for usage information.
"""

from __future__ import annotations

import argparse
import logging
import sys
from typing import Optional


LOG = logging.getLogger(__name__)


def get_parser() -> argparse.ArgumentParser:
	"""Create and return the argument parser."""
	parser = argparse.ArgumentParser(description="Simple chatbot CLI")
	parser.add_argument(
		"--name",
		"-n",
		help="your name (used in greetings)",
		default="User",
	)
	parser.add_argument(
		"--verbose",
		"-v",
		action="store_true",
		help="enable debug logging",
	)
	return parser


def process_message(user: str, message: str) -> str:
	"""Process a single user message and return a response.

	This is intentionally simple — replace or extend with ML/heuristics later.
	"""
	msg = message.strip().lower()
	if not msg:
		return "Please say something."
	if msg in {"hi", "hello", "hey"}:
		return f"Hello, {user}! How can I help you today?"
	if msg in {"bye", "quit", "exit"}:
		return "__exit__"
	# Echo fallback
	return f"You said: {message}"


def main(argv: Optional[list[str]] = None) -> int:
	"""Entry point for the chatbot CLI.

	Returns exit code (0 on success).
	"""
	argv = argv if argv is not None else sys.argv[1:]
	parser = get_parser()
	args = parser.parse_args(argv)

	logging.basicConfig(
		level=logging.DEBUG if args.verbose else logging.INFO,
		format="%(asctime)s %(levelname)s %(message)s",
	)

	LOG.debug("Starting chatbot with args: %s", args)

	print(f"Welcome to the simple chatbot, {args.name}!")
	print("Type 'quit' or 'exit' to leave.")

	try:
		while True:
			try:
				user_input = input(f"{args.name}> ")
			except EOFError:
				# Ctrl-D / EOF: exit gracefully
				print()
				break
			response = process_message(args.name, user_input)
			if response == "__exit__":
				print("Goodbye!")
				break
			print(response)
	except KeyboardInterrupt:
		print("\nInterrupted — goodbye!")
		return 0

	LOG.debug("Chatbot exiting normally")
	return 0


if __name__ == "__main__":
	raise SystemExit(main())