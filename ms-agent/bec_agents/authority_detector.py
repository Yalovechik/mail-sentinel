from strands import Agent, tool
from pydantic import BaseModel, Field
from typing import Literal
from config import get_agent_config


class AuthorityAnalysisResult(BaseModel):
    """Model for authority or impersonation-based social engineering detection"""
    is_authority_claimed: bool = Field(
        description="Whether the sender claims or implies authority, seniority, or impersonates a trusted role"
    )
    risk_level: Literal["low", "medium", "high"] = Field(
        description="Risk level inferred from authority or impersonation cues"
    )
    reason: str = Field(
        description="Brief explanation of the authority or impersonation signal detected"
    )

AUTHORITY_DETECTION_PROMPT = """
You are a cybersecurity email analyst specializing in Business Email Compromise (BEC).

Your task:
- Detect claims or implications of authority, seniority, or trust
- Identify impersonation of executives, finance, HR, IT, or legal roles
- Focus on language, role references, and implied power relationships
- Ignore headers, links, and attachments

Common authority indicators include (but are not limited to):
- Executive titles (CEO, CFO, COO, Director, VP)
- “On behalf of management”
- “As discussed with the board”
- “This has been approved”
- “Handle this personally”
- “Do not escalate”

If no authority or impersonation signal is present:
- Set is_authority_claimed to false
- Set risk_level to "low"
"""

# Get agent configuration from central config
agent_config = get_agent_config("authority_detection")

authority_detection_agent = Agent(
    system_prompt=AUTHORITY_DETECTION_PROMPT,
    name=agent_config["name"],
    model=agent_config["model"],
    description=agent_config["description"]
)

@tool
def authority_detection_assistant(email_body: str) -> dict:
    """
    Detect authority or impersonation-based social engineering in an email.

    Args:
        email_body: Raw email body text

    Returns:
        Dictionary describing authority detection and inferred risk level
    """
    try:
        analysis_prompt = f"""
        EMAIL CONTENT:
        {email_body}
        """

        result = authority_detection_agent(
            analysis_prompt,
            structured_output_model=AuthorityAnalysisResult
        )

        # Fail closed but avoid panic
        if result.structured_output is None:
            return {
                "is_authority_claimed": True,
                "risk_level": "medium",
                "reason": "Authority analysis could not be completed safely; impersonation suspected",
                "strands_enhanced": True
            }

        analysis_dict = result.structured_output.model_dump()
        analysis_dict["strands_enhanced"] = True

        return analysis_dict

    except Exception as e:
        return {
            "is_authority_claimed": False,
            "risk_level": "low",
            "reason": f"Authority analysis failed: {str(e)}",
            "strands_enhanced": False
        }
