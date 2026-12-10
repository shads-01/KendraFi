import pytest

from tests.agents.support import FIXTURE_NOW, canonical_draft_terms, canonical_risk, ref_utility as _ref_utility


@pytest.fixture
def ref_utility():
    return _ref_utility


@pytest.fixture
def policies():
    from api.agents.policy import load_agent_policies

    return load_agent_policies()


@pytest.fixture
def canonical_terms(policies):
    return canonical_draft_terms(policies["AGT-01"].account_address)


@pytest.fixture
def canonical_risk_report():
    return canonical_risk()


@pytest.fixture
def now():
    return FIXTURE_NOW
