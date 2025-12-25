from strands import Agent, tool
from pydantic import BaseModel, Field
from typing import Literal
from config import get_agent_config


class UrgencyAnalysisResult(BaseModel):
    """Model for urgency or pressure-based social engineering detection"""
    is_urgent: bool = Field(
        description="Whether the email uses urgency or pressure to prompt immediate action"
    )
    risk_level: Literal["low", "medium", "high"] = Field(
        description="Risk level inferred from urgency and pressure cues"
    )
    reason: str = Field(
        description="Brief explanation of the urgency or pressure detected"
    )

URGENCY_DETECTION_PROMPT = """
You are a cybersecurity email analyst specializing in Business Email Compromise (BEC).

Your task:
- Detect urgency, pressure, or time-sensitive language
- Identify attempts to rush the recipient or bypass normal processes
- Focus on wording, tone, and implied consequences
- Ignore headers, links, and attachments

Common urgency indicators include (but are not limited to):
- “urgent”, “immediately”, “ASAP”, “right away”
- “today only”, “before end of day”, “within 1 hour”
- “this cannot wait”, “no time to explain”
- Fear-based pressure (account suspension, penalties, loss of deal)

If no urgency or pressure is present:
- Set is_urgent to false
- Set risk_level to "low"
"""

# Get agent configuration from central config
agent_config = get_agent_config("urgency_detection")

urgency_detection_agent = Agent(
    system_prompt=URGENCY_DETECTION_PROMPT,
    name=agent_config["name"],
    model=agent_config["model"],
    description=agent_config["description"]
)

@tool
def urgency_detection_assistant(email_body: str) -> dict:
    """
    Detect urgency or pressure-based social engineering in an email.

    Args:
        email_body: Raw email body text

    Returns:
        Dictionary describing urgency detection and inferred risk level
    """
    try:
        analysis_prompt = f"""
        EMAIL CONTENT:
        {email_body}
        """

        result = urgency_detection_agent(
            analysis_prompt,
            structured_output_model=UrgencyAnalysisResult
        )

        # Fail closed but not alarmist
        if result.structured_output is None:
            return {
                "is_urgent": True,
                "risk_level": "medium",
                "reason": "Urgency analysis could not be completed safely; pressure-based language suspected",
                "strands_enhanced": True
            }

        analysis_dict = result.structured_output.model_dump()
        analysis_dict["strands_enhanced"] = True

        return analysis_dict

    except Exception as e:
        return {
            "is_urgent": False,
            "risk_level": "low",
            "reason": f"Urgency analysis failed: {str(e)}",
            "strands_enhanced": False
        }

TEST_EMAILS = [
    {
        "name": "Clear urgency",
        "email": "This is urgent. Please process the payment immediately."
    },
    {
        "name": "Soft urgency",
        "email": "Could you handle this today if possible? Thanks."
    },
    {
        "name": "No urgency",
        "email": "Please review the document when you have time."
    },
    {
        "name": "Fear-based pressure",
        "email": "If this is not resolved within 1 hour, the account will be suspended."
    }
]

for t in TEST_EMAILS:
    print("=" * 60)
    print(t["name"])
    print(urgency_detection_assistant(t["email"]))