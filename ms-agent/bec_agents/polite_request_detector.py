from strands import Agent, tool
from pydantic import BaseModel, Field
from typing import Literal
from config import get_agent_config

class PoliteRequestAnalysisResult(BaseModel):
    """Model for polite or indirect sensitive request analysis"""
    is_polite_request: bool = Field(
        description="Whether the email uses polite or indirect phrasing for a request"
    )
    risk_level: Literal["low", "medium", "high"] = Field(
        description="Risk level inferred from tone and context"
    )
    reason: str = Field(
        description="Brief explanation of why the tone is considered risky or benign"
    )


POLITE_REQUEST_PROMPT = """
You are a cybersecurity email analyst specializing in Business Email Compromise (BEC).

Your task:
- Detect polite, indirect, or socially engineered requests
- Focus on tone, phrasing, and implied intent rather than explicit commands
- Assume the sender may appear legitimate or authoritative
- Ignore headers, links, and attachments
- Do NOT judge technical indicators (links, domains, malware)

Examples include (but are not limited to):
- “Could you please…”
- “Would you mind helping with…”
- “I’d really appreciate if you could…”
- Polite language combined with requests for money, credentials, access, or documents

If no polite or indirect request is present:
- Set is_polite_request to false
- Set risk_level to "low"
"""

# Get agent configuration from central config
agent_config = get_agent_config("polite_request")

polite_request_agent = Agent(
    system_prompt=POLITE_REQUEST_PROMPT,
    name=agent_config["name"],
    model=agent_config["model"],
    description=agent_config["description"]
)

@tool
def polite_request_assistant(email_body: str) -> dict:
    """
    Detect polite or indirect social-engineering requests in an email.

    Args:
        email_body: Raw email body text

    Returns:
        Dictionary describing polite request detection and risk level
    """
    try:
        analysis_prompt = f"""
        EMAIL CONTENT:
        {email_body}
        """

        result = polite_request_agent(
            analysis_prompt,
            structured_output_model=PoliteRequestAnalysisResult
        )

        # Fail closed: if structured output is blocked or missing
        if result.structured_output is None:
            return {
                "is_polite_request": True,
                "risk_level": "medium",
                "reason": "Content could not be analyzed safely; polite social-engineering phrasing suspected",
                "strands_enhanced": True
            }

        analysis_dict = result.structured_output.model_dump()
        analysis_dict["strands_enhanced"] = True

        return analysis_dict

    except Exception as e:
        return {
            "is_polite_request": False,
            "risk_level": "low",
            "reason": f"Polite request analysis failed: {str(e)}",
            "strands_enhanced": False
        }
