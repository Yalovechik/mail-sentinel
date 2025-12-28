#!/usr/bin/env python3
"""
Email Classifier Agent
Classifies emails into predefined categories and returns results in JSON format
"""
import os
import boto3
# Set region before importing other modules
os.environ['AWS_DEFAULT_REGION'] = 'us-east-1'
os.environ['AWS_REGION'] = 'us-east-1'

# Configure boto3 default session to use us-east-1
boto3.setup_default_session(region_name='us-east-1')

from strands import Agent, tool
from bedrock_agentcore.runtime import BedrockAgentCoreApp
import email
import json
from typing import Literal
import logging

# Set up logging
logging.basicConfig(level=logging.INFO)

app = BedrockAgentCoreApp()

# Define the email categories as a type
EmailCategory = Literal["personal", "internal", "transactional", "newsletter", "marketing", "unknown"]

def get_classification_prompt(email_content: str) -> str:
    """Generate the classification prompt with all required fields"""
    return f"""Please analyze the following email content and classify it into one of these categories:
- "personal": Personal correspondence between individuals
- "internal": Internal company communications, work-related emails
- "transactional": Order confirmations, receipts, account notifications, service updates
- "newsletter": Regular newsletters, updates from subscribed services
- "marketing": Promotional emails, sales offers, advertising content
- "unknown": Cannot be determined or doesn't fit other categories

Email content:
{email_content}

Analyze the email headers (From, Subject, List-Id, etc.) and content to determine the category.

In addition, based on the email structure and language, infer:
- Whether this email is likely to contain many links (true/false)
- Whether it likely contains a single primary call-to-action (true/false)
- Whether it appears to be bulk-sent (true/false)
- The primary language of the email content (ISO 639-1 code like "en", "es", "fr", etc.)
- Your confidence in the language detection (0.0 to 1.0)

Return ONLY a JSON object with this exact structure:
{{
    "category": "one_of_the_categories_above",
    "confidence": 0.95,
    "reasoning": "Brief explanation of why this category was chosen",
    "language": "en",
    "language_confidence": 0.98,
    "structural_signals": {{
        "likely_has_many_links": true,
        "contains_primary_call_to_action": false,
        "bulk_indicators": true
    }}
}}

Do not include any other text or explanation outside the JSON object."""

def create_email_classifier_agent() -> Agent:
    """Create an email classifier agent"""
    
    @tool
    def classify_email_content(email_content: str) -> str:
        """Classify email content into predefined categories
        
        Args:
            email_content: The raw email content to classify
            
        Returns:
            JSON string with classification results
        """
        try:
            # Create the classification agent
            classifier_agent = Agent(
                model="us.amazon.nova-pro-v1:0",
                system_prompt="You are an expert email classifier. Analyze emails and return structured JSON classification results."
            )
            
            prompt = get_classification_prompt(email_content)
            result = classifier_agent(prompt)
            
            # Extract the message content
            if hasattr(result, 'message'):
                if isinstance(result.message, dict) and 'content' in result.message:
                    response_text = result.message['content'][0]['text']
                else:
                    response_text = str(result.message)
            else:
                response_text = str(result)
            
            # Try to parse as JSON to validate
            try:
                classification = json.loads(response_text.strip())
                return json.dumps(classification, indent=2)
            except json.JSONDecodeError:
                # Fallback if JSON parsing fails
                fallback = {
                    "category": "unknown",
                    "confidence": 0.0,
                    "reasoning": "Failed to parse classification result",
                    "language": "unknown",
                    "language_confidence": 0.0,
                    "structural_signals": {
                        "likely_has_many_links": False,
                        "contains_primary_call_to_action": False,
                        "bulk_indicators": False
                    }
                }
                return json.dumps(fallback, indent=2)
                
        except Exception as e:
            error_result = {
                "category": "unknown",
                "confidence": 0.0,
                "reasoning": f"Error during classification: {str(e)}",
                "language": "unknown",
                "language_confidence": 0.0,
                "structural_signals": {
                    "likely_has_many_links": False,
                    "contains_primary_call_to_action": False,
                    "bulk_indicators": False
                }
            }
            return json.dumps(error_result, indent=2)
    
    return Agent(
        tools=[classify_email_content],
        model="us.amazon.nova-pro-v1:0",
        name="EmailClassifierAgent",
        system_prompt="""You are an email security and classification agent. 
        Your primary function is to classify emails into categories and analyze their structure.
        When given email content, use the classify_email_content tool to analyze and categorize it.
        Always return structured JSON responses."""
    )

@app.entrypoint
async def invoke(payload=None):
    """Main entrypoint for the email classifier agent"""
    try:
        if not payload:
            return {
                "status": "error",
                "error": "No payload provided"
            }
        
        # Extract email content from payload
        email_content = payload.get("email_content", "")
        query = payload.get("prompt", "")
        
        if not email_content and not query:
            return {
                "status": "error",
                "error": "No email content or query provided"
            }
        
        # Create and use the agent
        agent = create_email_classifier_agent()
        
        if email_content:
            # Direct classification request
            response = agent(f"Please classify this email content: {email_content}")
        else:
            # General query
            response = agent(query)
        
        # Extract the response
        if hasattr(response, 'message'):
            if isinstance(response.message, dict) and 'content' in response.message:
                result_text = response.message['content'][0]['text']
            else:
                result_text = str(response.message)
        else:
            result_text = str(response)
        
        return {
            "status": "success",
            "response": result_text
        }

    except Exception as e:
        logging.error(f"Error in email classifier agent: {str(e)}")
        return {
            "status": "error",
            "error": str(e)
        }

if __name__ == "__main__":
    app.run()