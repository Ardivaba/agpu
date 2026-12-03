"""Unity's text assets (.mat, .prefab, .unity, .meta, .anim, .asset) with PyYAML.

A Unity YAML file is a stream of documents, each headed `--- !u!<class id> &<file id>` (sometimes followed by
`stripped`): a tag PyYAML does not know. This module cuts the stream at those headers and parses each body as plain
YAML, keeping class id and file id beside it.
"""
import re

import yaml

try:
    Loader = yaml.CSafeLoader           # libyaml: several times faster on big prefabs
except AttributeError:                  # pragma: no cover
    Loader = yaml.SafeLoader

HEADER = re.compile(r"^--- !u!(\d+) &(-?\d+)( stripped)?[ \t]*$", re.M)
GUID = re.compile(r"guid: ([0-9a-fA-F]{32})")


class UnityObject:
    """One document: `kind` is its single top-level key (MeshRenderer, Material, GameObject...), `data` what is under it."""

    def __init__(self, class_id, file_id, stripped, kind, data):
        self.class_id, self.file_id, self.stripped, self.kind, self.data = class_id, file_id, stripped, kind, data

    def __repr__(self):
        return "<%s &%d>" % (self.kind, self.file_id)


def load(text):
    """Every object of a Unity YAML file, in file order. A body that is not valid YAML is skipped."""
    objects = []
    headers = list(HEADER.finditer(text))
    for index, header in enumerate(headers):
        body = text[header.end():headers[index + 1].start() if index + 1 < len(headers) else len(text)]
        try:
            parsed = yaml.load(body, Loader=Loader)
        except yaml.YAMLError:
            continue
        if isinstance(parsed, dict) and parsed:
            kind = next(iter(parsed))
            data = parsed[kind] if isinstance(parsed[kind], dict) else {}
            objects.append(UnityObject(int(header.group(1)), int(header.group(2)), bool(header.group(3)), kind, data))
    return objects


def load_meta(text):
    """A .meta file (one plain YAML document) as a dict; {} when it cannot be parsed."""
    try:
        parsed = yaml.load(text, Loader=Loader)
    except yaml.YAMLError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def guid(reference):
    """The guid of an object reference `{fileID: 2800000, guid: 6c5c..., type: 3}` as 32 lower-case hex digits, or
    None for a null reference. (A guid made of digits only is read by YAML as a number.)"""
    if not isinstance(reference, dict) or "guid" not in reference:
        return None
    value = reference["guid"]
    if isinstance(value, int):
        value = "%032d" % value
    elif isinstance(value, float):       # 32 characters like 1234e5678...: YAML saw a float; the text is gone
        return None
    value = str(value).lower()
    return value if len(value) == 32 else None


def file_id(reference):
    return int(reference.get("fileID", 0)) if isinstance(reference, dict) else 0


def guids_in(text):
    """Every guid a text asset mentions, in order of first mention (no parsing: this runs over a whole package)."""
    seen, out = set(), []
    for found in GUID.findall(text):
        found = found.lower()
        if found not in seen:
            seen.add(found)
            out.append(found)
    return out
