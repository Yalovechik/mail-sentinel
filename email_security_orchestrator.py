#!/usr/bin/env python3
"""
Enhanced Email Security Orchestrator with BEC Quad Integration.

This module serves as the central coordination point for email security analysis,
combining multiple detection engines to provide comprehensive threat assessment.
It integrates ML-based phishing detection with specialized BEC (Business Email
Compromise) quad analysis for enhanced accuracy.

Components:
- ML Phishing Classifier: SageMaker-based machine learning detection
- BEC Quad Engine: Specialized BEC detection (Authority, Urgency, Polite, Request)
- AI Confidence Scorer: Intelligent result aggregation and scoring
- Centralized Orchestration: Coordinated analysis workflow

Author: MailSentinel Team
Version: 1.0.0
"""

import asyncio
import json
import logging
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field
from strands import Agent
from strands.types.exceptions import StructuredOutputException

from bec_agents.bec_quad_engine import analyze_email_bec_quad
from config import get_model, get_system_config
from bedrock_agentcore.runtime import BedrockAgentCoreApp

app = BedrockAgentCoreApp()

# ===============================================================================
# LOGGING SETUP
# ===============================================================================

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# ===============================================================================
# PYDANTIC MODELS FOR STRUCTURED OUTPUT
# ===============================================================================

class ComponentWeights(BaseModel):
    """Component weight distribution for confidence assessment."""
    ml_classifier: float = Field(
        description="Weight assigned to ML classifier results (0.0-1.0)",
        ge=0.0,
        le=1.0
    )
    bec_quad: float = Field(
        description="Weight assigned to BEC quad engine results (0.0-1.0)",
        ge=0.0,
        le=1.0
    )


class ConfidenceAssessment(BaseModel):
    """
    Structured output model for AI confidence assessment.
    
    This model ensures type-safe, validated responses from the AI confidence
    scoring agent, eliminating the need for manual JSON parsing and validation.
    """
    overall_confidence: float = Field(
        description="Final confidence score for phishing detection (0.0-1.0)",
        ge=0.0,
        le=1.0
    )
    is_phishing: bool = Field(
        description="Boolean determination of whether the email is phishing/BEC"
    )
    risk_level: str = Field(
        description="Risk assessment level",
        pattern="^(low|medium|high)$"
    )
    key_indicators: List[str] = Field(
        description="List of detected threat indicators and suspicious elements",
        default_factory=list
    )
    reasoning: str = Field(
        description="Detailed explanation of the assessment and decision rationale"
    )
    component_weights: ComponentWeights = Field(
        description="Weights assigned to each analysis component"
    )


# ===============================================================================
# TYPE DEFINITIONS
# ===============================================================================

@dataclass
class EmailAnalysisResult:
    """
    Comprehensive email analysis result container.
    
    Attributes:
        overall_confidence: Final confidence score (0.0-1.0)
        is_phishing: Boolean phishing determination
        risk_level: Risk assessment ("low", "medium", "high")
        key_indicators: List of detected threat indicators
        reasoning: Detailed explanation of the assessment
        component_results: Individual component analysis results
        ml_result: ML classifier results
        bec_quad_result: BEC quad engine results
        processing_time: Total analysis time in seconds
    """
    overall_confidence: float
    is_phishing: bool
    risk_level: str
    key_indicators: List[str]
    reasoning: str
    component_results: Dict[str, Any]
    ml_result: Optional[Dict[str, Any]] = None
    bec_quad_result: Optional[Dict[str, Any]] = None
    processing_time: Optional[float] = None

# ===============================================================================
# AI PROMPTS
# ===============================================================================

CONFIDENCE_SCORER_PROMPT = """
You are an expert cybersecurity analyst specializing in phishing and Business Email Compromise (BEC) detection.

Your task is to analyze the combined results from multiple security components and provide an intelligent confidence assessment.

You will receive analysis results from:
- ML classifier (machine learning phishing detection)
- BEC quad engine (aggregated results from Authority, Urgency, Polite, Request detectors)

Your responsibilities:
1. Intelligently interpret each component's results
2. Consider the context and relationships between findings
3. Weigh the significance of each component based on the specific email content
4. Provide a comprehensive confidence assessment
5. Stay reasonably close to the component baselines unless there is strong evidence to deviate

Consider these factors carefully:
- Multiple suspicious indicators increase overall confidence
- High-risk URLs or domains are strong phishing indicators
- Sensitive requests combined with authority claims are very suspicious
- Context matters — legitimate business emails may contain some risk indicators
- Failed or missing analysis components should not heavily influence the score
- Consistency with component baselines is important for system reliability
- BEC attacks often use subtle social engineering rather than obvious phishing markers

Provide your assessment using the structured output format. Be thorough in your reasoning
and clearly explain how you weighted different components and indicators.
"""

# ===============================================================================
# CORE ORCHESTRATION FUNCTIONS
# ===============================================================================

def email_orchestrator(
    email_body: str, 
    subject: str, 
    sender: str,
    include_ml: bool = True,
    include_bec_quad: bool = True
) -> EmailAnalysisResult:
    """
    Main orchestrator function that coordinates all email analysis components.
    
    This function orchestrates multiple security analysis engines to provide
    comprehensive email threat assessment. It combines ML-based phishing
    detection with specialized BEC quad analysis and uses AI to intelligently
    aggregate the results.
    
    Args:
        email_body: Raw email body text to analyze
        subject: Email subject line
        sender: Email sender address
        include_ml: Whether to include ML phishing analysis (default: True)
        include_bec_quad: Whether to include BEC quad analysis (default: True)
        
    Returns:
        EmailAnalysisResult containing comprehensive analysis results
        
    Raises:
        ValueError: If required parameters are missing
        RuntimeError: If all analysis components fail
        
    Example:
        >>> result = email_orchestrator(
        ...     email_body="Please transfer $10,000 urgently",
        ...     subject="Urgent Payment Required",
        ...     sender="ceo@company.com"
        ... )
        >>> print(result.is_phishing)  # True/False
        >>> print(result.overall_confidence)  # 0.85
    """
    import time
    start_time = time.time()
    
    # Validate input parameters
    if not all([email_body, subject, sender]):
        raise ValueError("Email body, subject, and sender are required")
    
    logger.info(f"Starting email analysis for sender: {sender}")
    logger.debug(f"Subject: {subject}")
    
    # Initialize results containers
    component_results = {}
    ml_result = None
    bec_quad_result = None
    
    # Run ML phishing analysis
    if include_ml:
        try:
            ml_result = _run_ml_analysis(email_body, subject, sender)
            component_results["ml_classifier"] = ml_result
            logger.info(f"ML analysis completed: {ml_result.get('present', False)}")
        except Exception as e:
            logger.error(f"ML analysis failed: {e}")
            component_results["ml_classifier"] = {"error": str(e)}
    
    # Run BEC quad analysis
    if include_bec_quad:
        try:
            bec_quad_result = _run_bec_quad_analysis(email_body, subject, sender)
            component_results["bec_quad"] = bec_quad_result
            logger.info(f"BEC quad analysis completed: confidence={bec_quad_result.get('confidence', 0):.3f}")
        except Exception as e:
            logger.error(f"BEC quad analysis failed: {e}")
            component_results["bec_quad"] = {"error": str(e)}
    
    # Ensure at least one analysis succeeded
    if not any(isinstance(result, dict) and "error" not in result 
               for result in component_results.values()):
        raise RuntimeError("All analysis components failed")
    
    # Run AI confidence scoring
    try:
        final_assessment = _run_confidence_scoring(component_results, email_body, subject, sender)
        logger.info(f"Final assessment: {final_assessment.is_phishing} "
                   f"(confidence: {final_assessment.overall_confidence:.3f})")
    except (StructuredOutputException, Exception) as e:
        logger.error(f"AI confidence scoring failed: {e}")
        raise RuntimeError(f"AI confidence scoring unavailable: {e}")
    
    # Calculate processing time
    processing_time = time.time() - start_time
    
    # Create comprehensive result
    result = EmailAnalysisResult(
        overall_confidence=final_assessment.overall_confidence,
        is_phishing=final_assessment.is_phishing,
        risk_level=final_assessment.risk_level,
        key_indicators=final_assessment.key_indicators,
        reasoning=final_assessment.reasoning,
        component_results=component_results,
        ml_result=ml_result,
        bec_quad_result=bec_quad_result,
        processing_time=processing_time
    )
    
    logger.info(f"Email analysis completed in {processing_time:.3f}s")
    return result


def _run_ml_analysis(email_body: str, subject: str, sender: str) -> Dict[str, Any]:
    """
    Execute ML phishing analysis using SageMaker endpoint.
    
    Args:
        email_body: Email content
        subject: Email subject
        sender: Email sender
        
    Returns:
        ML analysis results dictionary
    """
    try:
        # Import the invoke_sagemaker function from the ml_phishing package
        from ml_phishing import invoke_sagemaker
        
        logger.debug("Running ML phishing analysis")
        result = invoke_sagemaker(subject, email_body, sender)
        
        # Ensure consistent structure
        if not isinstance(result, dict):
            raise ValueError("ML analysis returned invalid result format")
            
        return result
        
    except ImportError as e:
        logger.error(f"ML module import failed: {e}")
        raise RuntimeError(f"ML analysis unavailable: {e}")
    except Exception as e:
        logger.error(f"ML analysis execution failed: {e}")
        raise


def _run_bec_quad_analysis(email_body: str, subject: str, sender: str) -> Dict[str, Any]:
    """
    Execute BEC quad analysis using specialized agents.
    
    Args:
        email_body: Email content
        subject: Email subject (currently not used by BEC quad engine)
        sender: Email sender (currently not used by BEC quad engine)
        
    Returns:
        BEC quad analysis results dictionary
    """
    try:
        logger.debug("Running BEC quad analysis")
        
        # Use the BEC quad engine (only takes email_body parameter)
        result = analyze_email_bec_quad(email_body)
        
        # Ensure consistent structure
        if not isinstance(result, dict):
            raise ValueError("BEC quad analysis returned invalid result format")
            
        return result
        
    except Exception as e:
        logger.error(f"BEC quad analysis execution failed: {e}")
        raise


def _run_confidence_scoring(
    component_results: Dict[str, Any], 
    email_body: str, 
    subject: str, 
    sender: str
) -> ConfidenceAssessment:
    """
    Use AI agent with structured output to intelligently score and aggregate component results.
    
    Args:
        component_results: Results from all analysis components
        email_body: Original email content for context
        subject: Email subject for context
        sender: Email sender for context
        
    Returns:
        ConfidenceAssessment Pydantic model with validated results
        
    Raises:
        StructuredOutputException: If AI response doesn't match expected schema
        RuntimeError: If agent invocation fails
    """
    try:
        # Initialize AI agent for confidence scoring
        model = get_model()
        confidence_agent = Agent(
            name="Email Security Confidence Scorer",
            model=model,
            system_prompt=CONFIDENCE_SCORER_PROMPT
        )
        
        # Prepare analysis context
        analysis_context = {
            "email_metadata": {
                "subject": subject,
                "sender": sender,
                "body_length": len(email_body)
            },
            "component_results": component_results,
            "email_content": email_body[:1000] + "..." if len(email_body) > 1000 else email_body
        }
        
        # Get AI assessment with structured output
        logger.debug("Running AI confidence scoring with structured output")
        
        async def get_structured_assessment():
            response = await confidence_agent.invoke_async(
                f"Analyze these email security results and provide confidence assessment:\n\n"
                f"{json.dumps(analysis_context, indent=2)}",
                structured_output_model=ConfidenceAssessment
            )
            return response
        
        # Run async method synchronously
        response = asyncio.run(get_structured_assessment())
        
        # Extract validated structured output
        assessment: ConfidenceAssessment = response.structured_output
        
        logger.debug(f"Structured assessment received: confidence={assessment.overall_confidence:.3f}, "
                    f"phishing={assessment.is_phishing}, risk={assessment.risk_level}")
        
        return assessment
            
    except StructuredOutputException as e:
        logger.error(f"Structured output validation failed: {e}")
        raise
    except Exception as e:
        logger.error(f"AI confidence scoring failed: {e}")
        raise


# ===============================================================================
# UTILITY FUNCTIONS
# ===============================================================================

def analyze_email_comprehensive(
    email_body: str,
    subject: str = "",
    sender: str = "",
    return_dict: bool = False
) -> Dict[str, Any]:
    """
    Convenience function for comprehensive email analysis.
    
    Args:
        email_body: Email content to analyze
        subject: Email subject line
        sender: Email sender address
        return_dict: Whether to return dict instead of EmailAnalysisResult
        
    Returns:
        Analysis results as dict or EmailAnalysisResult object
    """
    result = email_orchestrator(email_body, subject, sender)
    
    if return_dict:
        return {
            "overall_confidence": result.overall_confidence,
            "is_phishing": result.is_phishing,
            "risk_level": result.risk_level,
            "key_indicators": result.key_indicators,
            "reasoning": result.reasoning,
            "component_results": result.component_results,
            "processing_time": result.processing_time
        }
    
    return result


def get_analysis_summary(result: EmailAnalysisResult) -> str:
    """
    Generate human-readable summary of analysis results.
    
    Args:
        result: EmailAnalysisResult object
        
    Returns:
        Formatted summary string
    """
    status = "PHISHING DETECTED" if result.is_phishing else "LEGITIMATE"
    
    summary = f"""
Email Security Analysis Summary
==============================
Status: {status}
Risk Level: {result.risk_level.upper()}
Confidence: {result.overall_confidence:.1%}
Processing Time: {result.processing_time:.3f}s

Key Indicators:
{chr(10).join(f"• {indicator}" for indicator in result.key_indicators)}

Reasoning:
{result.reasoning}

Component Results:
• ML Classifier: {'✓' if 'ml_classifier' in result.component_results else '✗'}
• BEC Quad: {'✓' if 'bec_quad' in result.component_results else '✗'}
"""
    
    return summary.strip()


# ===============================================================================
# MAIN EXECUTION
# ===============================================================================
@app.entrypoint
def invoke(payload):
    """
    Main entrypoint function for Bedrock AgentCore integration.
    
    Expected payload format:
    {
        "email_body": "Email content to analyze",
        "subject": "Email subject line (optional)",
        "sender": "Email sender address (optional)"
    }
    
    Returns:
    {
        "overall_confidence": float,
        "is_phishing": bool,
        "risk_level": str,
        "key_indicators": list,
        "reasoning": str,
        "processing_time": float
    }
    """
    try:
        # Extract email data from payload
        email_body = payload.get("email_body", "")
        subject = payload.get("subject", "")
        sender = payload.get("sender", "")
        
        # Validate required input
        if not email_body:
            return {
                "error": "email_body is required in payload",
                "example_payload": {
                    "email_body": "Your email content here",
                    "subject": "Optional subject line",
                    "sender": "Optional sender address"
                }
            }
        
        logger.info(f"Processing email analysis request from sender: {sender}")
        
        # Run comprehensive analysis
        result = email_orchestrator(
            email_body=email_body,
            subject=subject,
            sender=sender
        )
        
        # Convert result to serializable dictionary
        response = {
            "overall_confidence": result.overall_confidence,
            "is_phishing": result.is_phishing,
            "risk_level": result.risk_level,
            "key_indicators": result.key_indicators,
            "reasoning": result.reasoning,
            "processing_time": result.processing_time,
            "component_results": result.component_results
        }
        
        logger.info(f"Analysis completed successfully: {result.is_phishing} "
                   f"(confidence: {result.overall_confidence:.3f})")
        
        return response
        
    except Exception as e:
        error_msg = f"Email analysis failed: {str(e)}"
        logger.error(error_msg)
        return {
            "error": error_msg,
            "is_phishing": False,
            "overall_confidence": 0.0
        }


if __name__ == "__main__":
    logger.info("Starting Bedrock AgentCore local server…")
    app.run()