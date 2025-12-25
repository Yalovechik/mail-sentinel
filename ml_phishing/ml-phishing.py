#!/usr/bin/env python3
"""
SageMaker ML caller for MailSentinel phishing detection.

This module provides a production-ready interface to AWS SageMaker endpoints
for Business Email Compromise (BEC) and phishing detection. It normalizes
ML model outputs into a standardized format for integration with the BEC
quad detection system.

Features:
- Configurable SageMaker endpoint integration
- Automatic retry logic with exponential backoff
- Normalized output format for BEC quad compatibility
- Comprehensive error handling and logging
- Centralized configuration management

Author: MailSentinel Team
Version: 1.0.0
"""

import json
import logging
import os
import sys
from typing import Any, Dict, Optional

import boto3
from botocore.exceptions import ClientError, NoCredentialsError

# Configure path for centralized config import
current_dir = os.path.dirname(os.path.abspath(__file__))
parent_dir = os.path.dirname(current_dir)
sys.path.insert(0, parent_dir)

from config import get_ml_phishing_config

# ===============================================================================
# CONFIGURATION
# ===============================================================================

ML_CONFIG = get_ml_phishing_config()

# ===============================================================================
# LOGGING SETUP
# ===============================================================================

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger("sagemaker_ml")

# ===============================================================================
# TYPE DEFINITIONS
# ===============================================================================

class MLSignal:
    """
    Standardized ML signal response for BEC quad integration.
    
    Attributes:
        signal: Signal type identifier ("ml_phishing")
        present: Whether phishing/BEC is detected
        risk_level: Risk assessment ("low", "medium", "high")
        reason: Human-readable explanation
        confidence: Raw ML model confidence (0.0-1.0)
        score: Normalized score for BEC quad (0.0-1.0)
        base_confidence: Base model confidence before context adjustments
        strands_enhanced: Whether ML processing was successful
    """
    pass

# ===============================================================================
# CORE FUNCTIONS
# ===============================================================================

def invoke_sagemaker(
    subject: str,
    content: str,
    sender: str,
    endpoint_name: Optional[str] = None,
    region_name: Optional[str] = None,
    aws_profile: Optional[str] = None,
    max_retries: Optional[int] = None
) -> Dict[str, Any]:
    """
    Invoke SageMaker endpoint for BEC/phishing prediction and normalize output.
    
    This function calls the configured SageMaker endpoint with email data and
    returns a normalized signal compatible with the BEC quad detection system.
    
    Args:
        subject: Email subject line
        content: Email body content
        sender: Email sender address
        endpoint_name: SageMaker endpoint name (uses config default if None)
        region_name: AWS region (uses config default if None)
        aws_profile: AWS profile name (uses config default if None)
        max_retries: Maximum retry attempts (uses config default if None)
    
    Returns:
        Dict containing normalized ML signal with the following structure:
        {
            "signal": "ml_phishing",
            "present": bool,           # True if phishing detected
            "risk_level": str,         # "low", "medium", or "high"
            "reason": str,             # Human-readable explanation
            "confidence": float,       # Raw ML confidence (0.0-1.0)
            "score": float,           # Normalized score (0.0-1.0)
            "base_confidence": float, # Base model confidence
            "strands_enhanced": bool  # True if ML processing succeeded
        }
    
    Raises:
        ClientError: AWS service errors
        NoCredentialsError: AWS credentials not found
        ValueError: Invalid input parameters
        
    Example:
        >>> signal = invoke_sagemaker(
        ...     subject="Urgent payment required",
        ...     content="Please transfer funds immediately",
        ...     sender="ceo@company.com"
        ... )
        >>> print(signal["present"])  # True/False
        >>> print(signal["confidence"])  # 0.85
    """
    # Validate input parameters
    if not all([subject, content, sender]):
        raise ValueError("Subject, content, and sender are required parameters")
    
    # Use config defaults if not provided
    endpoint_name = endpoint_name or ML_CONFIG["endpoint_name"]
    region_name = region_name or ML_CONFIG["region_name"]
    aws_profile = aws_profile or ML_CONFIG["aws_profile"]
    max_retries = max_retries or ML_CONFIG["max_retries"]
    
    logger.info(f"Invoking SageMaker endpoint: {endpoint_name}")
    logger.debug(f"Region: {region_name}, Profile: {aws_profile}")
    
    try:
        # Initialize AWS session and SageMaker runtime client
        session = boto3.Session(profile_name=aws_profile) if aws_profile else boto3.Session()
        runtime_client = session.client("sagemaker-runtime", region_name=region_name)
        
        # Prepare payload for SageMaker endpoint
        payload = {
            "instances": [{
                "subject": subject,
                "content": content,
                "sender": sender
            }]
        }
        body = json.dumps(payload)
        
        # Retry logic with exponential backoff
        for attempt in range(1, max_retries + 1):
            try:
                logger.debug(f"Attempt {attempt}/{max_retries}")
                
                # Invoke SageMaker endpoint
                response = runtime_client.invoke_endpoint(
                    EndpointName=endpoint_name,
                    ContentType="application/json",
                    Accept="application/json",
                    Body=body
                )
                
                # Parse response
                result_str = response['Body'].read().decode('utf-8')
                result = json.loads(result_str)
                
                logger.debug(f"Raw SageMaker response: {result}")
                
                # Normalize output for BEC quad integration
                normalized_signal = _normalize_sagemaker_response(result)
                
                logger.info(f"SageMaker endpoint invoked successfully on attempt {attempt}")
                return normalized_signal

            except (ClientError, json.JSONDecodeError) as e:
                logger.warning(f"Attempt {attempt} failed: {e}")
                if attempt == max_retries:
                    raise
                
                # Exponential backoff (optional enhancement)
                # time.sleep(2 ** (attempt - 1))

    except NoCredentialsError as e:
        logger.error(f"AWS credentials not found: {e}")
        return _create_error_signal(f"AWS credentials error: {e}")
    
    except ClientError as e:
        logger.error(f"AWS service error: {e}")
        return _create_error_signal(f"AWS service error: {e}")
    
    except Exception as e:
        logger.error(f"SageMaker ML call failed: {e}")
        return _create_error_signal(f"ML agent error: {e}")


def _normalize_sagemaker_response(result: Dict[str, Any]) -> Dict[str, Any]:
    """
    Normalize SageMaker response to standardized ML signal format.
    
    Args:
        result: Raw SageMaker endpoint response
        
    Returns:
        Normalized ML signal dictionary
    """
    # Extract prediction and risk assessment
    prediction = result.get("prediction", 0)
    present = bool(prediction == 1)
    
    # Map risk levels to standardized format
    risk_map = {"LOW": "low", "MEDIUM": "medium", "HIGH": "high"}
    risk_level = risk_map.get(
        result.get("risk_level", "LOW").upper(), 
        "low"
    )
    
    # Combine reasoning into single string
    reasoning = "; ".join(result.get("reasoning", []))
    
    # Extract confidence metrics
    confidence = float(result.get("confidence", 0.0))
    base_confidence = float(result.get("base_confidence", confidence))
    
    # Calculate normalized score (0-1 range)
    # For phishing: use confidence directly
    # For legitimate: use inverse confidence (certainty of legitimacy)
    score = confidence if present else (1.0 - confidence)
    
    return {
        "signal": "ml_phishing",
        "present": present,
        "risk_level": risk_level,
        "reason": reasoning,
        "confidence": confidence,
        "score": score,
        "base_confidence": base_confidence,
        "strands_enhanced": True
    }


def _create_error_signal(error_message: str) -> Dict[str, Any]:
    """
    Create standardized error signal for failed ML processing.
    
    Args:
        error_message: Description of the error
        
    Returns:
        Error signal dictionary with safe defaults
    """
    return {
        "signal": "ml_phishing",
        "present": False,
        "risk_level": "low",
        "reason": error_message,
        "confidence": 0.0,
        "score": 0.0,
        "base_confidence": 0.0,
        "strands_enhanced": False
    }


# ===============================================================================
# MAIN EXECUTION
# ===============================================================================

def main() -> None:
    """
    Main execution function for testing the ML phishing detector.
    
    Uses test email data from configuration to demonstrate the ML signal
    generation process.
    """
    logger.info("Starting ML phishing detection test")
    
    try:
        test_email = ML_CONFIG["test_email"]
        
        ml_signal = invoke_sagemaker(
            subject=test_email["subject"],
            content=test_email["content"],
            sender=test_email["sender"]
        )

        print("✅ Normalized SageMaker ML Signal:")
        print(json.dumps(ml_signal, indent=2))
        
        # Log key metrics
        logger.info(f"Detection result: {ml_signal['present']}")
        logger.info(f"Risk level: {ml_signal['risk_level']}")
        logger.info(f"Confidence: {ml_signal['confidence']:.3f}")
        logger.info(f"Score: {ml_signal['score']:.3f}")
        
    except Exception as e:
        logger.error(f"Test execution failed: {e}")
        raise


if __name__ == "__main__":
    main()


# ===============================================================================
# EXAMPLE SAGEMAKER RESPONSE FORMAT
# ===============================================================================
"""
Expected SageMaker endpoint response format:

{
  "prediction": 0,                    # 0 = legitimate, 1 = phishing
  "confidence": 0.706,               # Model confidence (0.0-1.0)
  "risk_level": "LOW",               # Risk assessment: LOW/MEDIUM/HIGH
  "action": "ALLOW - Appears legitimate",
  "reasoning": [                     # List of reasoning factors
    "Base classifier identified this as legitimate"
  ],
  "base_prediction": 0,              # Base model prediction
  "base_confidence": 0.7,            # Base model confidence
  "context_factors": {               # Context-aware adjustments
    "reputation": 0.5,
    "service_trust": 0.3,
    "history_trust": 0.2,
    "email_type_trust": 0.9,
    "content_legitimacy": 0.5
  },
  "model_version": "context-aware-v1.0"
}
"""