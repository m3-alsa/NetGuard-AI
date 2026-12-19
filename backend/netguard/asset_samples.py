"""Synthetic S4 registers. These records are local data, never network targets."""

PROFILES = {
    "atlas": ("Atlas register", "Asset inventory"),
    "ownership": ("Ownership register", "Ownership review"),
    "records": ("Records register", "Records review"),
}

PROFILE_NAMES = frozenset(label for _, label in PROFILES.values())

# The same resource can be observed independently. Only an explicit link row
# is evidence of a relationship. A shared address prefix is never a link.
SAMPLES = {
    "Atlas register": [
        {
            "asset": "H1",
            "name": "Atlas",
            "alias": "Operations",
            "address": "192.0.2.10",
        },
        {"asset": "H2", "name": "Records", "address": "192.0.2.20"},
        {"asset": "H3", "name": "Archive", "address": "192.0.2.30"},
        {"link": ["H1", "H2"]},
        {
            "asset": "H1",
            "protocol": "tcp",
            "port": 443,
            "service": "Catalog",
            "version": "1.0",
        },
        {"asset": "H1", "protocol": "udp", "port": 443, "service": "Catalog"},
        {"asset": "H3", "port": 443},
        {
            "asset": "H1",
            "case": "owner-missing",
            "certainty": "Confirmed",
            "severity": "Medium",
        },
    ],
    "Ownership register": [
        {
            "asset": "H1",
            "protocol": "tcp",
            "port": 443,
            "service": "Catalog",
            "version": "1.0",
        },
        {"asset": "H1", "case": "owner-missing", "certainty": "Confirmed"},
    ],
    "Records register": [
        {"asset": "H2", "protocol": "tcp", "port": 443, "service": "Records"},
        {
            "asset": "H1",
            "protocol": "tcp",
            "port": 443,
            "service": "Directory",
            "version": "2.0",
        },
        {
            "asset": "H2",
            "case": "date-missing",
            "certainty": "Potential",
            "missing": "Review date needs human verification",
        },
    ],
}
