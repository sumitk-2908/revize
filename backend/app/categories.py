from enum import Enum


class DocCategory(str, Enum):
    notes = "notes"
    pyq = "pyq"
    syllabus = "syllabus"
    tutorial_sheet = "tutorial_sheet"
