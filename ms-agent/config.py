#!/usr/bin/env python3
"""
Central configuration for MailSentinel BEC Detection System
"""

from typing import Dict, Any, Literal

# Model Configuration
DEFAULT_MODEL = "us.amazon.nova-pro-v1:0"

# Alternative models for different use cases
MODELS = {
    "default": "us.amazon.nova-pro-v1:0",
    "fast": "us.amazon.nova-lite-v1:0",
    "premium": "us.amazon.nova-pro-v1:0",
    "anthropic": "claude-3-5-sonnet-20241022",
    "openai": "gpt-4o",
}

# BEC Quad Configuration
BEC_QUAD_CONFIG = {
    "weights": {
        "bec_request": 0.40,
        "authority": 0.25,
        "urgency": 0.20,
        "polite": 0.15,
    },
    "risk_multipliers": {
        "low": 0.5,
        "medium": 1.0,
        "high": 1.2,
    },
    "confidence_thresholds": {
        "critical": 0.85,
        "high": 0.65,
        "medium": 0.45,
        "low": 0.0,
    }
}

# Agent Configuration
AGENT_CONFIG = {
    "bec_request": {
        "name": "BEC Request Detection Agent",
        "description": "Specialized agent for detecting Business Email Compromise attacks",
        "model": DEFAULT_MODEL,
    },
    "polite_request": {
        "name": "Polite Request Detection Agent", 
        "description": "Detects polite or indirect social-engineering language commonly used in BEC attacks",
        "model": DEFAULT_MODEL,
    },
    "urgency_detection": {
        "name": "Urgency Detection Agent",
        "description": "Detects urgency or pressure-based language commonly used in BEC and phishing attacks",
        "model": DEFAULT_MODEL,
    },
    "authority_detection": {
        "name": "Authority Detection Agent",
        "description": "Detects authority claims or impersonation commonly used in BEC attacks",
        "model": DEFAULT_MODEL,
    }
}

# ML Phishing Configuration
ML_PHISHING_CONFIG = {
    "endpoint_name": "phishing-detector-dev",
    "region_name": "us-east-1",
    "aws_profile": "llabsandbox",  # Optional: your AWS profile
    "max_retries": 3,
    "test_email": {
        "subject": "Urgent: Please update payment information",
        "content": "Dear Finance Team, please transfer $10,000 to the new bank account by EOD.",
        "sender": "ceo@example.com"
    }
}

# System Configuration
SYSTEM_CONFIG = {
    "version": "mailsentinel-rules-v1",
    "explainable": True,
    "ml_used": False,
    "max_retries": 3,
    "timeout_seconds": 30,
}

# Logging Configuration
LOGGING_CONFIG = {
    "level": "INFO",
    "format": "%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    "handlers": ["console", "file"],
    "file_path": "mailsentinel.log"
}


def get_model(model_key: str = "default") -> str:
    """
    Get model name by key.
    
    Args:
        model_key: Key from MODELS dict or direct model name
        
    Returns:
        Model name string
    """
    return MODELS.get(model_key, model_key)


def get_agent_config(agent_type: str) -> Dict[str, Any]:
    """
    Get configuration for a specific agent type.
    
    Args:
        agent_type: Type of agent (bec_request, polite_request, etc.)
        
    Returns:
        Agent configuration dictionary
    """
    config = AGENT_CONFIG.get(agent_type, {})
    if not config:
        # Return default config for unknown agent types
        return {
            "name": f"{agent_type.title()} Agent",
            "description": f"Agent for {agent_type} analysis",
            "model": DEFAULT_MODEL,
        }
    return config.copy()


def update_model_globally(new_model: str) -> None:
    """
    Update the default model globally.
    
    Args:
        new_model: New model name to use as default
    """
    global DEFAULT_MODEL
    DEFAULT_MODEL = new_model
    
    # Update all agent configs
    for agent_type in AGENT_CONFIG:
        AGENT_CONFIG[agent_type]["model"] = new_model


def get_bec_quad_config() -> Dict[str, Any]:
    """Get BEC quad configuration."""
    return BEC_QUAD_CONFIG.copy()


def get_system_config() -> Dict[str, Any]:
    """Get system configuration."""
    return SYSTEM_CONFIG.copy()


def get_ml_phishing_config() -> Dict[str, Any]:
    """Get ML phishing configuration."""
    return ML_PHISHING_CONFIG.copy()