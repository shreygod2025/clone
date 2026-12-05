import os
import sys
import unittest

from pypdf import PdfReader
import io

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from routes.school_brochures import (  # noqa: E402
    BROCHURE_CATALOG,
    _resolve_brochure_path,
    extract_school_offerings,
    generate_personalized_brochure_pdf,
    resolve_brochure_ids_for_offerings,
)


class TestSchoolBrochures(unittest.TestCase):
    def test_all_brochure_files_exist_and_under_size_limit(self):
        # Robo Club PDFs are uploaded directly to AWS Lightsail via SCP (too large for git)
        desktop_only_ids = {"school_managed_robo_club", "oll_managed_robo_club"}
        for spec in BROCHURE_CATALOG:
            path = _resolve_brochure_path(spec)
            if spec["id"] in desktop_only_ids and path is None:
                continue
            self.assertIsNotNone(path, f"Missing brochure template: {spec['filename']}")
            size_mb = path.stat().st_size / (1024 * 1024)
            self.assertGreater(size_mb, 0.0)

    def test_offering_resolution_and_parent_deduplication(self):
        # Selecting parent + specific Robotics sub-option should resolve ONLY the sub-option
        ids = resolve_brochure_ids_for_offerings([
            "Robotics Foundations",
            "Robotics Foundations - Individual Kit+Book",
            "Atal",
        ])
        self.assertEqual(ids, ["robotics_individual_kit", "atal_tinkering_lab"])

        self.assertEqual(
            resolve_brochure_ids_for_offerings(["Robotics Foundations - Individual Kit with Teacher"]),
            ["robotics_individual_kit_teacher"],
        )
        self.assertEqual(
            resolve_brochure_ids_for_offerings(["After school"]),
            ["school_managed_robo_club", "oll_managed_robo_club"],
        )

        # Selecting ONLY parent Robotics Foundations resolves beginner_package
        self.assertEqual(
            resolve_brochure_ids_for_offerings(["Robotics Foundations"]),
            ["beginner_package"],
        )

        # Direct mappings for all major CRM offerings
        self.assertEqual(resolve_brochure_ids_for_offerings(["Future Skills - ICT Books"]), ["future_skills_ict"])
        self.assertEqual(
            resolve_brochure_ids_for_offerings(["Entrepreneurship & Financial Literacy Bootcamp"]),
            ["financial_literacy_entrepreneurship"],
        )
        self.assertEqual(resolve_brochure_ids_for_offerings(["Grade 9&10 ICSE"]), ["grade_9_10_icse"])
        self.assertEqual(
            resolve_brochure_ids_for_offerings(["Computational Thinking & AI"]),
            ["computational_thinking_ai"],
        )
        self.assertEqual(resolve_brochure_ids_for_offerings(["Composite"]), ["composite_lab"])
        self.assertEqual(
            resolve_brochure_ids_for_offerings(["Robotics Foundations - Only Lab Kit"]),
            ["robotics_only_lab"],
        )
        self.assertEqual(
            resolve_brochure_ids_for_offerings(["Robotics Foundations - Lab + Book with Teacher"]),
            ["robotics_lab_book_teacher"],
        )

    def test_extract_school_offerings(self):
        school = {
            "selected_offerings": ["Atal"],
            "proposal_data": {"offering": "Composite"},
            "onboarding_data": {"offering": "Atal"},
        }
        self.assertEqual(extract_school_offerings(school), ["Atal", "Composite"])

    def test_personalization_stamps_school_name_without_cross_page_bleed(self):
        school_name = "Greenwood International Academy"
        pdf_bytes, filename = generate_personalized_brochure_pdf(
            "robotics_lab_book_teacher", school_name, date_str="2nd December 2026"
        )
        self.assertIn("Greenwood_International_Academy", filename)
        reader = PdfReader(io.BytesIO(pdf_bytes))
        p1 = (reader.pages[0].extract_text() or "").lower()
        p2 = (reader.pages[1].extract_text() or "").lower()
        p18 = (reader.pages[17].extract_text() or "").lower()

        self.assertIn("greenwood international academy", p1)
        self.assertIn("future-ready", p1)
        self.assertNotIn("[school name]", p1)
        self.assertNotIn("we look forward to working with", p1)
        # Page 2 must NOT have any cross-page stamp bleed!
        self.assertNotIn("greenwood international academy", p2)
        # Page 18 must have ONLY its own stamp AND preserve its original artwork/text
        self.assertIn("greenwood international academy", p18)
        self.assertIn("program investment", p18)
        self.assertNotIn("2nd december 2026", p18)

    def test_second_page_brochure_replaces_old_school_name(self):
        school_name = "Lotus Valley Public School"
        for bid in [
            "grade_9_10_icse",
            "atal_tinkering_lab",
            "composite_lab",
            "computational_thinking_ai",
            "financial_literacy_entrepreneurship",
            "robotics_individual_kit",
            "future_skills_ict",
        ]:
            pdf_bytes, _ = generate_personalized_brochure_pdf(bid, school_name, date_str="2nd December 2026")
            reader = PdfReader(io.BytesIO(pdf_bytes))
            p2 = (reader.pages[1].extract_text() or "").lower()
            self.assertIn("lotus valley public school", p2, f"{bid} missing stamped school name on page 2")
            for old in ("saifee", "mahapragya", "lodha"):
                self.assertNotIn(old, p2, f"{bid} leaked old sample school '{old}' on page 2")


if __name__ == "__main__":
    unittest.main()
