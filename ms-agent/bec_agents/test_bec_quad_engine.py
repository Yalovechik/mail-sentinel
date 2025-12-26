#!/usr/bin/env python3
"""
Test suite for BEC Quad Aggregation Engine
Tests the normalized signal contract, aggregation logic, and confidence classification.
"""

from typing import Dict, Any, List
from .bec_quad_engine import (
    NormalizedSignal,
    normalize_agent_output,
    aggregate_bec_quad,
    synthesize_explanation,
    classify_confidence,
    create_mailsentinel_response,
    process_email_with_bec_quad,
    analyze_email_bec_quad,
    WEIGHTS,
    RISK_MULTIPLIER,
    CONFIDENCE_THRESHOLDS
)
from config import get_bec_quad_config, get_system_config


class TestNormalizedSignalContract:
    """Test the normalized signal contract and conversion"""
    
    def test_normalize_bec_request_agent(self):
        """Test normalization of BEC request agent output"""
        agent_result = {
            "is_sensitive_request": True,
            "risk_level": "high",
            "reason": "Requests wire transfer",
            "category": "financial"
        }
        
        normalized = normalize_agent_output("bec_request", agent_result)
        
        assert normalized["signal"] == "bec_request"
        assert normalized["present"] is True
        assert normalized["risk_level"] == "high"
        assert normalized["reason"] == "Requests wire transfer"
    
    def test_normalize_polite_agent(self):
        """Test normalization of polite request agent output"""
        agent_result = {
            "is_polite_request": True,
            "risk_level": "medium",
            "reason": "Uses polite phrasing to lower suspicion"
        }
        
        normalized = normalize_agent_output("polite", agent_result)
        
        assert normalized["signal"] == "polite"
        assert normalized["present"] is True
        assert normalized["risk_level"] == "medium"
        assert normalized["reason"] == "Uses polite phrasing to lower suspicion"
    
    def test_normalize_urgency_agent(self):
        """Test normalization of urgency agent output"""
        agent_result = {
            "is_urgent": True,
            "risk_level": "high",
            "reason": "Requests immediate action"
        }
        
        normalized = normalize_agent_output("urgency", agent_result)
        
        assert normalized["signal"] == "urgency"
        assert normalized["present"] is True
        assert normalized["risk_level"] == "high"
        assert normalized["reason"] == "Requests immediate action"
    
    def test_normalize_authority_agent(self):
        """Test normalization of authority agent output"""
        agent_result = {
            "is_authority_claimed": False,
            "risk_level": "low",
            "reason": "No authority claim detected"
        }
        
        normalized = normalize_agent_output("authority", agent_result)
        
        assert normalized["signal"] == "authority"
        assert normalized["present"] is False
        assert normalized["risk_level"] == "low"
        assert normalized["reason"] == "No authority claim detected"
    
    def test_normalize_invalid_risk_level(self):
        """Test handling of invalid risk levels"""
        agent_result = {
            "is_sensitive_request": True,
            "risk_level": "invalid",
            "reason": "Test reason"
        }
        
        normalized = normalize_agent_output("bec_request", agent_result)
        
        assert normalized["risk_level"] == "low"  # Should default to low


class TestBECAggregation:
    """Test BEC quad aggregation logic"""
    
    def test_no_sensitive_request_returns_benign(self):
        """Test that missing sensitive request returns benign result"""
        signals = [
            NormalizedSignal(signal="bec_request", present=False, risk_level="low", reason="No sensitive request"),
            NormalizedSignal(signal="polite", present=True, risk_level="high", reason="Very polite"),
            NormalizedSignal(signal="urgency", present=True, risk_level="high", reason="Very urgent"),
            NormalizedSignal(signal="authority", present=True, risk_level="high", reason="Claims authority"),
        ]
        
        result = aggregate_bec_quad(signals)
        
        assert result["bec_quad_triggered"] is False
        assert result["bec_quad_score"] == 0.0
        assert result["label"] == "benign"
        assert result["confidence"] == "low"
        assert result["pattern"] == []
        assert "No sensitive request detected" in result["explanation"]
    
    def test_classic_bec_pattern_high_score(self):
        """Test classic BEC pattern with all signals present"""
        signals = [
            NormalizedSignal(signal="bec_request", present=True, risk_level="high", reason="Wire transfer request"),
            NormalizedSignal(signal="polite", present=True, risk_level="medium", reason="Polite phrasing"),
            NormalizedSignal(signal="urgency", present=True, risk_level="high", reason="Immediate action required"),
            NormalizedSignal(signal="authority", present=True, risk_level="high", reason="Claims to be CEO"),
        ]
        
        result = aggregate_bec_quad(signals)
        
        # Calculate expected score: 0.40*1.2 + 0.15*1.0 + 0.20*1.2 + 0.25*1.2 = 1.02 -> capped to 1.0
        expected_score = min(1.0, 0.40*1.2 + 0.15*1.0 + 0.20*1.2 + 0.25*1.2)
        
        assert result["bec_quad_triggered"] is True
        assert result["bec_quad_score"] == round(expected_score, 2)
        assert result["label"] == "malicious"
        assert result["confidence"] == "critical"
        assert set(result["pattern"]) == {"bec_request", "polite", "urgency", "authority"}
        assert "characteristic of Business Email Compromise" in result["explanation"]
    
    def test_partial_bec_pattern_medium_score(self):
        """Test partial BEC pattern with medium score"""
        signals = [
            NormalizedSignal(signal="bec_request", present=True, risk_level="medium", reason="Credential request"),
            NormalizedSignal(signal="polite", present=True, risk_level="low", reason="Somewhat polite"),
            NormalizedSignal(signal="urgency", present=False, risk_level="low", reason="No urgency"),
            NormalizedSignal(signal="authority", present=False, risk_level="low", reason="No authority claim"),
        ]
        
        result = aggregate_bec_quad(signals)
        
        # Calculate expected score: 0.40*1.0 + 0.15*0.5 = 0.475
        expected_score = 0.40*1.0 + 0.15*0.5
        
        assert result["bec_quad_triggered"] is True
        assert result["bec_quad_score"] == round(expected_score, 2)
        assert result["label"] == "suspicious"
        assert result["confidence"] == "medium"
        assert set(result["pattern"]) == {"bec_request", "polite"}
    
    def test_minimal_bec_pattern_low_score(self):
        """Test minimal BEC pattern with only sensitive request"""
        signals = [
            NormalizedSignal(signal="bec_request", present=True, risk_level="low", reason="Minor request"),
            NormalizedSignal(signal="polite", present=False, risk_level="low", reason="Not polite"),
            NormalizedSignal(signal="urgency", present=False, risk_level="low", reason="No urgency"),
            NormalizedSignal(signal="authority", present=False, risk_level="low", reason="No authority"),
        ]
        
        result = aggregate_bec_quad(signals)
        
        # Calculate expected score: 0.40*0.5 = 0.20
        expected_score = 0.40*0.5
        
        assert result["bec_quad_triggered"] is True
        assert result["bec_quad_score"] == round(expected_score, 2)
        assert result["label"] == "benign"
        assert result["confidence"] == "low"
        assert result["pattern"] == ["bec_request"]


class TestConfidenceClassification:
    """Test confidence tier classification"""
    
    def test_critical_confidence(self):
        """Test critical confidence classification"""
        label, confidence = classify_confidence(0.90, ["bec_request", "authority", "urgency"])
        assert label == "malicious"
        assert confidence == "critical"
    
    def test_high_confidence(self):
        """Test high confidence classification"""
        label, confidence = classify_confidence(0.70, ["bec_request", "authority"])
        assert label == "malicious"
        assert confidence == "high"
    
    def test_medium_confidence(self):
        """Test medium confidence classification"""
        label, confidence = classify_confidence(0.50, ["bec_request"])
        assert label == "suspicious"
        assert confidence == "medium"
    
    def test_low_confidence(self):
        """Test low confidence classification"""
        label, confidence = classify_confidence(0.30, ["bec_request"])
        assert label == "benign"
        assert confidence == "low"
    
    def test_boundary_conditions(self):
        """Test boundary conditions for confidence classification"""
        config = get_bec_quad_config()
        thresholds = config["confidence_thresholds"]
        
        # Test exact boundaries
        assert classify_confidence(thresholds["critical"], [])[1] == "critical"
        assert classify_confidence(thresholds["critical"] - 0.01, [])[1] == "high"
        assert classify_confidence(thresholds["high"], [])[1] == "high"
        assert classify_confidence(thresholds["high"] - 0.01, [])[1] == "medium"
        assert classify_confidence(thresholds["medium"], [])[1] == "medium"
        assert classify_confidence(thresholds["medium"] - 0.01, [])[1] == "low"


class TestConfiguration:
    """Test configuration loading and usage"""
    
    def test_weights_loaded_from_config(self):
        """Test that weights are loaded from configuration"""
        config = get_bec_quad_config()
        assert WEIGHTS == config["weights"]
    
    def test_risk_multipliers_loaded_from_config(self):
        """Test that risk multipliers are loaded from configuration"""
        config = get_bec_quad_config()
        assert RISK_MULTIPLIER == config["risk_multipliers"]
    
    def test_confidence_thresholds_loaded_from_config(self):
        """Test that confidence thresholds are loaded from configuration"""
        config = get_bec_quad_config()
        assert CONFIDENCE_THRESHOLDS == config["confidence_thresholds"]
    
    def test_system_config_loaded(self):
        """Test that system configuration is loaded"""
        config = get_system_config()
        assert "version" in config
        assert "explainable" in config
        assert "ml_used" in config


class TestExplanationSynthesis:
    """Test human-readable explanation generation"""
    
    def test_full_pattern_explanation(self):
        """Test explanation with all patterns"""
        pattern = ["bec_request", "authority", "urgency", "polite"]
        reasons = ["Wire transfer", "Claims CEO", "Urgent", "Very polite"]
        
        explanation = synthesize_explanation(pattern, reasons)
        
        assert "sensitive request" in explanation
        assert "authority impersonation" in explanation
        assert "urgent language" in explanation
        assert "polite or indirect phrasing" in explanation
        assert "characteristic of Business Email Compromise" in explanation
    
    def test_partial_pattern_explanation(self):
        """Test explanation with partial pattern"""
        pattern = ["bec_request", "urgency"]
        reasons = ["Financial request", "Time pressure"]
        
        explanation = synthesize_explanation(pattern, reasons)
        
        assert "sensitive request" in explanation
        assert "urgent language" in explanation
        assert "authority impersonation" not in explanation
        assert "polite or indirect phrasing" not in explanation
        assert "characteristic of Business Email Compromise" in explanation
    
    def test_empty_pattern_explanation(self):
        """Test explanation with no patterns"""
        explanation = synthesize_explanation([], [])
        assert explanation == "No BEC indicators detected."


class TestMailSentinelResponse:
    """Test final MailSentinel response format"""
    
    def test_complete_response_structure(self):
        """Test complete response structure matches specification"""
        # Create test data
        bec_quad_result = {
            "bec_quad_triggered": True,
            "bec_quad_score": 0.78,
            "confidence": "high",
            "label": "malicious",
            "pattern": ["bec_request", "urgency", "polite"],
            "explanation": "Test explanation"
        }
        
        normalized_signals = [
            NormalizedSignal(signal="bec_request", present=True, risk_level="high", reason="Requests a wire transfer"),
            NormalizedSignal(signal="urgency", present=True, risk_level="high", reason="Requests immediate action"),
            NormalizedSignal(signal="polite", present=True, risk_level="medium", reason="Uses polite phrasing"),
            NormalizedSignal(signal="authority", present=False, risk_level="low", reason="No authority claim detected"),
        ]
        
        response = create_mailsentinel_response(bec_quad_result, normalized_signals)
        
        # Test top-level structure
        assert "verdict" in response
        assert "expert_analysis" in response
        assert "signals" in response
        assert "engine" in response
        
        # Test verdict structure
        verdict = response["verdict"]
        assert verdict["label"] == "malicious"
        assert verdict["confidence"] == "high"
        assert verdict["score"] == 0.78
        
        # Test expert_analysis structure
        expert = response["expert_analysis"]
        assert expert["bec_quad_triggered"] is True
        assert expert["pattern"] == ["bec_request", "urgency", "polite"]
        assert expert["explanation"] == "Test explanation"
        
        # Test signals structure
        signals = response["signals"]
        assert len(signals) == 4
        for signal in signals:
            assert "signal" in signal
            assert "present" in signal
            assert "risk_level" in signal
            assert "reason" in signal
        
        # Test engine structure
        engine = response["engine"]
        system_config = get_system_config()
        assert engine["version"] == system_config["version"]
        assert engine["explainable"] == system_config["explainable"]
        assert engine["ml_used"] == system_config["ml_used"]


# Test data for manual testing
TEST_EMAIL_SCENARIOS = [
    {
        "name": "Classic BEC - CEO Impersonation",
        "email": """
        Subject: Urgent Wire Transfer Required
        
        Hi,
        
        I hope this email finds you well. I'm currently in a meeting with potential investors and need your immediate assistance with a confidential wire transfer.
        
        Could you please arrange to transfer $50,000 to the following account by end of day? This is for a time-sensitive acquisition opportunity that cannot wait.
        
        Please handle this personally and do not discuss with anyone else as this deal is highly confidential.
        
        Best regards,
        John Smith
        CEO
        """,
        "expected_signals": ["bec_request", "authority", "urgency", "polite"],
        "expected_risk": "high"
    },
    {
        "name": "Benign Business Email",
        "email": """
        Subject: Monthly Report Review
        
        Hi team,
        
        Please review the attached monthly report when you have a chance. Let me know if you have any questions or need clarification on any of the data points.
        
        The deadline for feedback is next Friday, so no rush.
        
        Thanks,
        Sarah
        """,
        "expected_signals": [],
        "expected_risk": "low"
    }
]


def run_basic_tests():
    """Run basic functionality tests"""
    print("Running BEC Quad Engine Tests...")
    
    # Test configuration loading
    print("\n1. Testing configuration loading...")
    config = get_bec_quad_config()
    print(f"Weights: {config['weights']}")
    print(f"Risk multipliers: {config['risk_multipliers']}")
    print(f"Confidence thresholds: {config['confidence_thresholds']}")
    
    # Test normalization
    print("\n2. Testing signal normalization...")
    test_result = {
        "is_sensitive_request": True,
        "risk_level": "high",
        "reason": "Wire transfer request"
    }
    normalized = normalize_agent_output("bec_request", test_result)
    print(f"Normalized signal: {normalized}")
    
    # Test aggregation
    print("\n3. Testing BEC quad aggregation...")
    test_signals = [
        NormalizedSignal(signal="bec_request", present=True, risk_level="high", reason="Wire transfer"),
        NormalizedSignal(signal="polite", present=True, risk_level="medium", reason="Polite tone"),
        NormalizedSignal(signal="urgency", present=True, risk_level="high", reason="Immediate action"),
        NormalizedSignal(signal="authority", present=False, risk_level="low", reason="No authority claim"),
    ]
    
    result = aggregate_bec_quad(test_signals)
    print(f"Aggregation result: {result}")
    
    # Test complete response
    print("\n4. Testing complete MailSentinel response...")
    response = create_mailsentinel_response(result, test_signals)
    print(f"Complete response structure: {list(response.keys())}")
    print(f"Verdict: {response['verdict']}")
    print(f"Pattern: {response['expert_analysis']['pattern']}")
    print(f"Engine: {response['engine']}")
    
    print("\nAll basic tests completed successfully!")


if __name__ == "__main__":
    run_basic_tests()