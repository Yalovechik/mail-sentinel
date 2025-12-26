#!/usr/bin/env python3
"""
BEC Quad Aggregation Engine
Implements the normalized signal contract and aggregation logic for Business Email Compromise detection.
"""

from typing import Literal, TypedDict, Dict, List, Tuple, Any
import logging
from config import get_bec_quad_config, get_system_config

logger = logging.getLogger(__name__)

# Load configuration
bec_config = get_bec_quad_config()
system_config = get_system_config()

# Extract configuration values
WEIGHTS = bec_config["weights"]
RISK_MULTIPLIER = bec_config["risk_multipliers"]
CONFIDENCE_THRESHOLDS = bec_config["confidence_thresholds"]


class NormalizedSignal(TypedDict):
    """Normalized signal contract - every agent must output this shape"""
    signal: Literal["bec_request", "polite", "urgency", "authority"]
    present: bool
    risk_level: Literal["low", "medium", "high"]
    reason: str


def normalize_agent_output(agent_name: str, agent_result: Dict[str, Any]) -> NormalizedSignal:
    """
    Convert agent-specific output to normalized signal contract.
    
    Args:
        agent_name: Name of the agent ("bec_request", "polite", "urgency", "authority")
        agent_result: Raw output from the agent
        
    Returns:
        NormalizedSignal with standardized format
    """
    # Map agent names to signal names
    signal_map = {
        "bec_request": "bec_request",
        "sensitive_request": "bec_request",  # alias
        "polite": "polite",
        "polite_request": "polite",  # alias
        "urgency": "urgency",
        "urgency_request": "urgency",  # alias
        "authority": "authority",
        "authority_request": "authority",  # alias
    }
    
    signal_name = signal_map.get(agent_name, agent_name)
    
    # Extract present status based on agent type
    if agent_name in ["bec_request", "sensitive_request"]:
        present = agent_result.get("is_sensitive_request", False)
    elif agent_name in ["polite", "polite_request"]:
        present = agent_result.get("is_polite_request", False)
    elif agent_name in ["urgency", "urgency_request"]:
        present = agent_result.get("is_urgent", False)
    elif agent_name in ["authority", "authority_request"]:
        present = agent_result.get("is_authority_claimed", False)
    else:
        present = False
    
    # Extract risk level and reason
    risk_level = agent_result.get("risk_level", "low")
    reason = agent_result.get("reason", "No analysis available")
    
    # Validate risk level
    if risk_level not in ["low", "medium", "high"]:
        risk_level = "low"
    
    return NormalizedSignal(
        signal=signal_name,
        present=present,
        risk_level=risk_level,
        reason=reason
    )


def aggregate_bec_quad(signals: List[NormalizedSignal]) -> Dict[str, Any]:
    """
    Aggregate BEC quad signals into final assessment.
    
    Args:
        signals: List of normalized signals from all agents
        
    Returns:
        Dictionary with BEC quad assessment results
    """
    score = 0.0
    active_signals = []
    explanations = []
    
    # Create signal map for easy lookup
    signal_map = {s["signal"]: s for s in signals}
    
    # Rule 1: Sensitive request is mandatory for BEC
    bec_signal = signal_map.get("bec_request")
    if not bec_signal or not bec_signal["present"]:
        return {
            "bec_quad_triggered": False,
            "bec_quad_score": 0.0,
            "confidence": "low",
            "label": "benign",
            "pattern": [],
            "explanation": "No sensitive request detected."
        }
    
    # Score each signal
    for signal_name, weight in WEIGHTS.items():
        signal = signal_map.get(signal_name)
        if not signal or not signal["present"]:
            continue
        
        multiplier = RISK_MULTIPLIER[signal["risk_level"]]
        score += weight * multiplier
        
        active_signals.append(signal_name)
        explanations.append(signal["reason"])
    
    # Cap score to 1.0
    score = min(score, 1.0)
    
    # Determine confidence tier
    label, confidence = classify_confidence(score, active_signals)
    
    return {
        "bec_quad_triggered": True,
        "bec_quad_score": round(score, 2),
        "confidence": confidence,
        "label": label,
        "pattern": active_signals,
        "explanation": synthesize_explanation(active_signals, explanations)
    }


def synthesize_explanation(pattern: List[str], reasons: List[str]) -> str:
    """
    Generate human-readable explanation from detected patterns.
    
    Args:
        pattern: List of active signal names
        reasons: List of reasons from each signal
        
    Returns:
        Human-readable explanation string
    """
    if not pattern:
        return "No BEC indicators detected."
    
    key_map = {
        "bec_request": "a sensitive request",
        "authority": "authority impersonation",
        "urgency": "urgent language",
        "polite": "polite or indirect phrasing",
    }
    
    readable = ", ".join(key_map[p] for p in pattern if p in key_map)
    return f"The email combines {readable}, which is characteristic of Business Email Compromise."


def classify_confidence(score: float, pattern: List[str]) -> Tuple[str, str]:
    """
    Classify confidence level based on score and pattern.
    
    Args:
        score: Aggregated BEC score (0-1)
        pattern: List of active signal names
        
    Returns:
        Tuple of (label, confidence)
    """
    if score >= CONFIDENCE_THRESHOLDS["critical"]:
        return "malicious", "critical"
    
    if score >= CONFIDENCE_THRESHOLDS["high"]:
        return "malicious", "high"
    
    if score >= CONFIDENCE_THRESHOLDS["medium"]:
        return "suspicious", "medium"
    
    return "benign", "low"


def create_mailsentinel_response(
    bec_quad_result: Dict[str, Any],
    normalized_signals: List[NormalizedSignal],
    version: str = None
) -> Dict[str, Any]:
    """
    Create final MailSentinel response in the specified schema.
    
    Args:
        bec_quad_result: Result from aggregate_bec_quad
        normalized_signals: List of all normalized signals
        version: Engine version string (uses system config if None)
        
    Returns:
        Complete MailSentinel response dictionary
    """
    if version is None:
        version = system_config["version"]
        
    return {
        "verdict": {
            "label": bec_quad_result["label"],
            "confidence": bec_quad_result["confidence"],
            "score": bec_quad_result["bec_quad_score"]
        },
        "expert_analysis": {
            "bec_quad_triggered": bec_quad_result["bec_quad_triggered"],
            "pattern": bec_quad_result["pattern"],
            "explanation": bec_quad_result["explanation"]
        },
        "signals": [
            {
                "signal": signal["signal"],
                "present": signal["present"],
                "risk_level": signal["risk_level"],
                "reason": signal["reason"]
            }
            for signal in normalized_signals
        ],
        "engine": {
            "version": version,
            "explainable": system_config["explainable"],
            "ml_used": system_config["ml_used"]
        }
    }


def process_email_with_bec_quad(
    bec_result: Dict[str, Any],
    polite_result: Dict[str, Any],
    urgency_result: Dict[str, Any],
    authority_result: Dict[str, Any]
) -> Dict[str, Any]:
    """
    Complete BEC quad processing pipeline.
    
    Args:
        bec_result: Result from BEC/sensitive request agent
        polite_result: Result from polite request agent
        urgency_result: Result from urgency detection agent
        authority_result: Result from authority detection agent
        
    Returns:
        Complete MailSentinel response
    """
    try:
        # Normalize all agent outputs
        normalized_signals = [
            normalize_agent_output("bec_request", bec_result),
            normalize_agent_output("polite", polite_result),
            normalize_agent_output("urgency", urgency_result),
            normalize_agent_output("authority", authority_result),
        ]
        
        # Aggregate signals
        bec_quad_result = aggregate_bec_quad(normalized_signals)
        
        # Create final response
        response = create_mailsentinel_response(bec_quad_result, normalized_signals)
        
        logger.info(f"BEC Quad Analysis Complete - Score: {bec_quad_result['bec_quad_score']}, "
                   f"Label: {bec_quad_result['label']}, Pattern: {bec_quad_result['pattern']}")
        
        return response
        
    except Exception as e:
        logger.error(f"BEC quad processing failed: {e}")
        
        # Return safe fallback response
        return {
            "verdict": {
                "label": "benign",
                "confidence": "low",
                "score": 0.0
            },
            "expert_analysis": {
                "bec_quad_triggered": False,
                "pattern": [],
                "explanation": f"BEC analysis failed: {str(e)}"
            },
            "signals": [],
            "engine": {
                "version": system_config["version"],
                "explainable": system_config["explainable"],
                "ml_used": system_config["ml_used"]
            }
        }


# Convenience function for testing
def analyze_email_bec_quad(email_body: str) -> Dict[str, Any]:
    """
    Analyze an email using all BEC quad agents and return aggregated result.
    
    Args:
        email_body: Raw email body text
        
    Returns:
        Complete MailSentinel response
    """
    from .bec_request_detector import sensitive_request_assistant
    from .polite_request_detector import polite_request_assistant
    from .urgency_detector import urgency_detection_assistant
    from .authority_detector import authority_detection_assistant
    
    # Run all agents
    bec_result = sensitive_request_assistant(email_body)
    polite_result = polite_request_assistant(email_body)
    urgency_result = urgency_detection_assistant(email_body)
    authority_result = authority_detection_assistant(email_body)
    
    # Process with BEC quad
    return process_email_with_bec_quad(bec_result, polite_result, urgency_result, authority_result)