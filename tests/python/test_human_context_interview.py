import ast
import importlib.util
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock


MODULE_PATH = (
    Path(__file__).resolve().parents[2]
    / "scripts"
    / "human_context_interview.py"
)
SPEC = importlib.util.spec_from_file_location(
    "human_context_interview",
    MODULE_PATH,
)
assert SPEC is not None and SPEC.loader is not None
human_context_interview = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(human_context_interview)

FIXED_TIME = datetime(2026, 7, 25, 12, 34, 56, tzinfo=timezone.utc)


def fictional_person():
    return {
        "id": "Person-0123456789abcdef",
        "createdAt": "2026-07-25T12:00:00Z",
        "updatedAt": "2026-07-25T12:00:00Z",
        "name": "Morgan Example",
        "rolesToUser": ["teammate"],
        "relationshipStart": "2016-04",
        "relationshipEnd": "unknown",
        "roleChanges": [],
        "knownEmailAddresses": ["morgan@example.invalid"],
        "knownAddresses": ["1 Fictional Way, Exampleville"],
        "communicationChannels": ["fictional chat, 2016"],
        "importance": "central to a fictional project",
        "knownFacts": ["worked on Project Example"],
        "memoriesInterpretations": ["communication felt frequent"],
        "changesOverTime": [],
        "questionsToTest": ["did activity decline after 2018?"],
        "uncertainty": "dates are approximate",
        "doNotInferNotes": ["do not infer friendship"],
        "confidence": "medium",
    }


class HumanContextInterviewTests(unittest.TestCase):
    def test_new_file_creation_uses_minimal_private_schema(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / "working" / "context" / "human-context.json"
            summary = root / "working" / "context" / "human-context-summary.md"
            with mock.patch.object(
                human_context_interview,
                "run_interview",
            ):
                result = human_context_interview.main(
                    ["--output", str(output), "--summary", str(summary)]
                )
            self.assertEqual(result, 0)
            self.assertTrue(output.is_file())
            self.assertTrue(summary.is_file())
            context = json.loads(output.read_text(encoding="utf-8"))
            for collection in human_context_interview.COLLECTIONS:
                self.assertEqual(context[collection], [])
            self.assertEqual(
                context["interpretationBoundary"]["archiveDerivedEvidence"],
                "Not created by this interview.",
            )
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            self.assertEqual(output.parent.stat().st_mode & 0o777, 0o700)

    def test_atomic_save_replaces_temporary_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / "human-context.json"
            summary = root / "human-context-summary.md"
            context = human_context_interview.new_context(FIXED_TIME)
            with mock.patch.object(
                human_context_interview.os,
                "replace",
                wraps=human_context_interview.os.replace,
            ) as replace:
                human_context_interview.save_context(
                    context,
                    output,
                    summary,
                    FIXED_TIME,
                )
            self.assertEqual(replace.call_count, 2)
            self.assertEqual(list(root.glob(".*.tmp")), [])
            self.assertEqual(
                json.loads(output.read_text(encoding="utf-8"))["version"],
                1,
            )

    def test_backup_creation_is_timestamped_and_preserves_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "human-context.json"
            original = b'{"fictional": true}\n'
            path.write_bytes(original)
            backup = human_context_interview.create_timestamped_backup(
                path,
                FIXED_TIME,
            )
            self.assertEqual(
                backup.name,
                "human-context.backup-20260725T123456Z.json",
            )
            self.assertEqual(backup.read_bytes(), original)
            self.assertEqual(backup.stat().st_mode & 0o777, 0o600)

    def test_editing_existing_person_preserves_id_and_blank_values(self):
        person = fictional_person()
        responses = iter(
            [
                "",
                "former teammate, mentor",
                *([""] * (len(human_context_interview.PEOPLE_FIELDS) - 2)),
            ]
        )
        edited = human_context_interview.collect_record(
            "people",
            existing=person,
            input_fn=lambda _prompt: next(responses),
            output_fn=lambda _message: None,
            now=FIXED_TIME,
        )
        self.assertEqual(edited["id"], person["id"])
        self.assertEqual(edited["name"], "Morgan Example")
        self.assertEqual(
            edited["rolesToUser"],
            ["former teammate", "mentor"],
        )
        self.assertEqual(edited["knownFacts"], person["knownFacts"])

    def test_completed_menu_record_is_saved_and_resumes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / "human-context.json"
            summary = root / "human-context-summary.md"
            context = human_context_interview.new_context(FIXED_TIME)
            human_context_interview.save_context(
                context,
                output,
                summary,
                FIXED_TIME,
            )
            field_values = [
                "Taylor Fiction",
                "neighbor",
                "2007",
                "unknown",
                "",
                "taylor@example.invalid",
                "2 Example Street, Fictiontown",
                "fictional forum, 2007",
                "important fictional context",
                "lived in Exampleville",
                "may have communicated often",
                "",
                "when did communication change?",
                "approximate dates",
                "do not infer motives",
                "low",
            ]
            responses = iter(["1", *field_values, "12"])
            human_context_interview.run_interview(
                context,
                output,
                summary,
                input_fn=lambda _prompt: next(responses),
                output_fn=lambda _message: None,
            )
            saved = human_context_interview.load_context(output)
            self.assertEqual(len(saved["people"]), 1)
            self.assertEqual(saved["people"][0]["name"], "Taylor Fiction")
            self.assertRegex(saved["people"][0]["id"], r"^Person-[0-9a-f]{16}$")

    def test_summary_generation_labels_memory_and_fact_boundaries(self):
        context = human_context_interview.new_context(FIXED_TIME)
        context["people"].append(fictional_person())
        context["timeline"].append(
            {
                "id": "Timeline-fedcba9876543210",
                "title": "Moved to Exampleville",
                "knownFacts": ["lease began in 2016"],
                "memoriesInterpretations": ["felt like a new chapter"],
                "questionsToTest": ["did channel use change?"],
            }
        )
        rendered = human_context_interview.render_summary(context)
        self.assertIn("Private local enrichment, not ground truth", rendered)
        self.assertIn("Known facts", rendered)
        self.assertIn("Memories or interpretations", rendered)
        self.assertIn("Questions to test", rendered)
        self.assertIn("User-confirmed email addresses", rendered)
        self.assertIn("Known physical or geographic addresses", rendered)
        self.assertIn("Morgan Example", rendered)
        self.assertIn("Moved to Exampleville", rendered)

    def test_defaults_and_persisted_values_contain_no_absolute_paths(self):
        self.assertFalse(human_context_interview.DEFAULT_OUTPUT_PATH.is_absolute())
        self.assertFalse(human_context_interview.DEFAULT_SUMMARY_PATH.is_absolute())
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / "human-context.json"
            summary = root / "human-context-summary.md"
            context = human_context_interview.new_context(FIXED_TIME)
            human_context_interview.save_context(
                context,
                output,
                summary,
                FIXED_TIME,
            )
            self.assertNotIn(str(root), output.read_text(encoding="utf-8"))
            self.assertNotIn(str(root), summary.read_text(encoding="utf-8"))

    def test_module_has_no_network_or_source_archive_access(self):
        source = MODULE_PATH.read_text(encoding="utf-8")
        tree = ast.parse(source)
        imports = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imports.update(alias.name.split(".")[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imports.add(node.module.split(".")[0])
        self.assertTrue(
            imports.isdisjoint(
                {
                    "email",
                    "http",
                    "mailbox",
                    "requests",
                    "socket",
                    "sqlite3",
                    "urllib",
                    "zipfile",
                }
            )
        )
        self.assertNotIn("private-data/", source)
        self.assertNotRegex(source, r"\.(?:olm|pst|ost|mbox|ics|vcf|vcard)")
        parser_help = human_context_interview.build_parser().format_help()
        self.assertNotIn("--archive", parser_help)
        self.assertNotIn("--source", parser_help)


if __name__ == "__main__":
    unittest.main()
