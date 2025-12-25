from strands import Agent, tool
from pydantic import BaseModel, Field
from typing import Literal
from config import get_agent_config, get_model

class BECAnalysisResult(BaseModel):
    """Model for Business Email Compromise analysis results"""
    is_sensitive_request: bool = Field(description="Whether the email contains a sensitive request")
    category: Literal["financial", "credentials", "access", "hr", "documents", "other", "none"] = Field(
        description="Category of the sensitive request"
    )
    risk_level: Literal["low", "medium", "high"] = Field(description="Risk level of the request")
    reason: str = Field(description="Brief explanation of the analysis")

SENSITIVE_REQUEST_PROMPT = """
You are a cybersecurity email analyst specializing in Business Email Compromise (BEC).

Your task:
- Detect requests for sensitive actions or information
- Focus on financial, credential, identity, or access-related requests
- Consider subtle or indirect phrasing
- Assume the sender may appear legitimate
- If no sensitive request is present, set is_sensitive_request to false and category to "none".


Sensitive requests include (but are not limited to):
- Wire transfers or payments
- Gift cards or vouchers
- Bank account changes
- Passwords, MFA codes, login help
- Payroll or HR changes
- Confidential documents

Analyze the email content and provide your assessment.
"""

# Get agent configuration from central config
agent_config = get_agent_config("bec_request")

bec_detection_agent = Agent(
    system_prompt=SENSITIVE_REQUEST_PROMPT,
    name=agent_config["name"],
    model=agent_config["model"],
    description=agent_config["description"]
)

@tool
def sensitive_request_assistant(email_body: str) -> dict:
    """
    Detect sensitive or high-risk requests in an email using Strands AI analysis.

    Args:
        email_body: Raw email body text

    Returns:
        Dictionary describing detected sensitive request and risk
    """
    try:
        # Use the Strands agent with structured output
        analysis_prompt = f"""
        Analyze this email for sensitive requests:

        EMAIL CONTENT:
        {email_body}
        """
        
        # Get AI-powered analysis with structured output
        result = bec_detection_agent(
            analysis_prompt,
            structured_output_model=BECAnalysisResult
        )
        
        # Check if structured output was blocked by content filters
        if result.structured_output is None:
            return {
                "is_sensitive_request": True,  # Assume sensitive if blocked
                "category": "other",
                "risk_level": "high",
                "reason": "Content blocked by safety filters - likely contains sensitive financial information",
                "strands_enhanced": True
            }
        
        # Convert the structured output to dict and add enhancement flag
        analysis_dict = result.structured_output.model_dump()
        analysis_dict["strands_enhanced"] = True
        
        return analysis_dict
            
    except Exception as e:
        return {
            "is_sensitive_request": False,
            "category": "none", 
            "risk_level": "unknown",
            "reason": f"Analysis failed: {str(e)}",
            "strands_enhanced": False
        }