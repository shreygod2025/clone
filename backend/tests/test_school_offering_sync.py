import sys
import os
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from utils.school_offering_sync import (
    normalize_phone_key,
    normalize_school_name,
    inquiries_belong_to_same_school,
    merge_offerings_into_doc,
    merge_two_school_inquiries,
    pick_primary_cross_stage_parent,
    plan_same_stage_auto_consolidations,
)


class TestSchoolOfferingSync(unittest.TestCase):
    def test_phone_matching_across_formats(self):
        self.assertEqual(normalize_phone_key("+91 81053 75333"), "8105375333")
        self.assertEqual(normalize_phone_key("08105375333"), "8105375333")
        self.assertEqual(normalize_phone_key("8105375333"), "8105375333")

    def test_same_school_matches_screenshot_scenario(self):
        card1 = {
            "id": "id-1",
            "school_name": "Birla Open Minds International School",
            "phone": "8105375333",
            "location": "Bangalore",
            "status": "new",
        }
        card2 = {
            "id": "id-2",
            "school_name": "Birla Open Minds International School, KR Puram",
            "phone": "+91 8105375333",
            "location": "KR Puram, Bengaluru, Karnataka",
            "status": "new",
        }
        self.assertTrue(inquiries_belong_to_same_school(card1, card2))

    def test_same_name_different_city_without_phone_does_not_collide(self):
        s1 = {"id": "1", "school_name": "Delhi Public School", "phone": "9999999999", "location": "Pune"}
        s2 = {"id": "2", "school_name": "Delhi Public School", "phone": "8888888888", "location": "Jaipur"}
        self.assertFalse(inquiries_belong_to_same_school(s1, s2))

    def test_same_stage_offering_merge(self):
        existing = {
            "id": "inq-1",
            "school_name": "Birla Open Minds International School",
            "phone": "8105375333",
            "status": "new",
            "selected_offerings": [],
            "support_needed": ["robotics-curriculum-kits", "robotics-lab-setup"],
            "programs_interested": ["robotics", "coding", "ai"],
            "created_at": "2026-12-24T10:00:00+00:00",
            "comments": [],
            "school_contacts": [{"name": "Prithvik Aniketh", "phone_number": "8105375333", "email": ""}],
        }
        incoming = {
            "school_name": "Birla Open Minds International School, KR Puram",
            "phone": "8105375333",
            "contact_name": "Prithvik Aniketh",
            "support_needed": ["ai-center-excellence", "agentic-ai-workshop"],
            "programs_interested": ["ai"],
            "source": "website",
            "notes": "Requested AI setup",
        }
        set_fields, acts = merge_offerings_into_doc(existing, incoming, "2026-12-25T11:00:00+00:00", "Prithvik Aniketh")
        self.assertEqual(
            set_fields["support_needed"],
            ["robotics-curriculum-kits", "robotics-lab-setup", "ai-center-excellence", "agentic-ai-workshop"],
        )
        self.assertEqual(len(set_fields["offering_requests"]), 2)
        self.assertEqual(len(set_fields["comments"]), 1)
        self.assertEqual(len(acts), 1)
        self.assertEqual(acts[0]["type"], "offering_added")

    def test_merge_two_existing_duplicates(self):
        target = {
            "id": "t-1",
            "school_name": "Birla Open Minds International School",
            "status": "new",
            "support_needed": ["robotics-curriculum-kits"],
            "programs_interested": ["robotics"],
            "created_at": "2026-12-24T10:00:00+00:00",
            "comments": [],
            "documents": [],
            "school_contacts": [],
        }
        source = {
            "id": "s-1",
            "school_name": "Birla Open Minds International School, KR Puram",
            "status": "new",
            "support_needed": ["ai-center-excellence", "agentic-ai-workshop"],
            "programs_interested": ["ai"],
            "created_at": "2026-12-25T10:00:00+00:00",
            "comments": [{"text": "Call tomorrow", "author": "Adi", "created_at": "2026-12-25T11:00:00+00:00"}],
            "documents": [],
            "school_contacts": [],
        }
        target_set, acts, source_archive = merge_two_school_inquiries(target, source, "2026-12-27T15:00:00+00:00", "Admin")
        self.assertEqual(target_set["support_needed"], ["robotics-curriculum-kits", "ai-center-excellence", "agentic-ai-workshop"])
        self.assertEqual(len(target_set["offering_requests"]), 2)
        self.assertEqual(source_archive["status"], "archived")
        self.assertEqual(source_archive["merged_into"], "t-1")
        self.assertEqual(acts[0]["type"], "inquiries_merged")

    def test_pick_primary_cross_stage_parent(self):
        matches = [
            {"id": "1", "status": "new", "updated_at": "2026-12-25"},
            {"id": "2", "status": "active", "updated_at": "2026-12-20"},
            {"id": "3", "status": "meeting_done", "updated_at": "2026-12-24"},
        ]
        self.assertEqual(pick_primary_cross_stage_parent(matches)["id"], "2")

    def test_distinct_branches_and_unrelated_schools_never_merge(self):
        bhandup = {"id": "p1", "school_name": "Pawar Public School, Bhandup", "phone": "9892216687", "location": "Mumbai"}
        dombivali = {"id": "p2", "school_name": "Pawar Public School, Dombivali", "phone": "8425884429", "location": "Mumbai"}
        self.assertFalse(inquiries_belong_to_same_school(bhandup, dombivali))

        # Colliding BDE mobile phone on completely different school names must not merge
        ymc = {"id": "u1", "school_name": "YMC Studio's", "phone": "6265290743", "location": "Kolkata"}
        rg = {"id": "u2", "school_name": "Rajeev Gandhi HR. SEC. School, Bhopal", "phone": "6265290743", "location": "Bhopal"}
        self.assertFalse(inquiries_belong_to_same_school(ymc, rg))

    def test_suburb_match_and_cross_stage_consolidation(self):
        s_converted = {
            "id": "conv-1",
            "school_name": "Rassaz ICSE And International School Mira Road",
            "phone": "919833021355",
            "location": "Mumbai",
            "status": "converted",
            "support_needed": ["robotics-curriculum-kits"],
            "programs_interested": ["robotics"],
            "created_at": "2026-12-20T10:00:00+00:00",
        }
        s_new = {
            "id": "new-2",
            "school_name": "Rassaz ICSE And International School Mira Road",
            "phone": "9833021355",
            "location": "Mumbai",
            "status": "new",
            "support_needed": ["ai-center-excellence"],
            "programs_interested": ["ai"],
            "created_at": "2026-12-26T10:00:00+00:00",
        }
        out, plans = plan_same_stage_auto_consolidations([s_new, s_converted], "2026-12-28T11:00:00+00:00", "Auto Sync", cross_stage=True)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["id"], "conv-1")
        self.assertEqual(out[0]["status"], "converted")
        self.assertTrue(out[0]["has_new_offering"])
        self.assertEqual(out[0]["support_needed"], ["robotics-curriculum-kits", "ai-center-excellence"])
        self.assertEqual(len(plans[0]["archived_sources"]), 1)
        self.assertEqual(plans[0]["archived_sources"][0][0], "new-2")

    def test_unarchive_reopened_on_new_offering(self):
        archived = {
            "id": "arch-1",
            "school_name": "Sunrise Academy",
            "phone": "9820011223",
            "location": "Mumbai",
            "status": "archived",
            "support_needed": ["robotics-books"],
            "programs_interested": ["robotics"],
            "created_at": "2026-11-01T10:00:00+00:00",
            "comments": [],
            "school_contacts": [],
        }
        incoming = {
            "school_name": "Sunrise Academy",
            "phone": "9820011223",
            "support_needed": ["ai-seminar"],
            "programs_interested": ["ai"],
            "source": "manual",
        }
        set_fields, acts = merge_offerings_into_doc(archived, incoming, "2026-12-28T11:22:00+00:00", "Yash")
        self.assertEqual(set_fields["status"], "new")
        self.assertEqual(set_fields["unarchived_at"], "2026-12-28T11:22:00+00:00")
        self.assertEqual(set_fields["support_needed"], ["robotics-books", "ai-seminar"])
        self.assertTrue(set_fields["has_new_offering"])
        self.assertIn("Unarchived", acts[0]["description"])


if __name__ == "__main__":
    unittest.main()
