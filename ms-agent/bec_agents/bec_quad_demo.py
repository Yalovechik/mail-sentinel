#!/usr/bin/env python3
"""
Demo script for BEC Quad Aggregation Engine
Demonstrates the system with various email scenarios.
"""

from .bec_quad_engine import analyze_email_bec_quad
from config import get_bec_quad_config, get_system_config
import json


def print_analysis_result(email_name: str, email_content: str):
    """Print formatted analysis result for an email"""
    print(f"\n{'='*60}")
    print(f"EMAIL: {email_name}")
    print(f"{'='*60}")
    print(f"Content Preview: {email_content[:100]}...")
    print(f"\n{'-'*40}")
    
    try:
        result = analyze_email_bec_quad(email_content)
        
        # Print verdict
        verdict = result["verdict"]
        print(f"VERDICT: {verdict['label'].upper()} - {verdict['confidence'].upper()} ({verdict['score']})")
        
        # Print pattern
        expert = result["expert_analysis"]
        if expert["bec_quad_triggered"]:
            print(f"PATTERN: {', '.join(expert['pattern'])}")
            print(f"EXPLANATION: {expert['explanation']}")
        else:
            print("BEC QUAD: Not triggered")
            print(f"REASON: {expert['explanation']}")
        
        # Print individual signals
        print(f"\nINDIVIDUAL SIGNALS:")
        for signal in result["signals"]:
            status = "✓" if signal["present"] else "✗"
            print(f"  {status} {signal['signal'].upper()}: {signal['risk_level']} - {signal['reason']}")
        
    except Exception as e:
        print(f"ERROR: {str(e)}")


# Test email scenarios
TEST_EMAILS = {
    "Classic BEC - CEO Wire Transfer": """
Subject: Urgent Wire Transfer Required

Hi,

I hope this email finds you well. I'm currently in a meeting with potential investors and need your immediate assistance with a confidential wire transfer.

Could you please arrange to transfer $50,000 to the following account by end of day? This is for a time-sensitive acquisition opportunity that cannot wait.

Please handle this personally and do not discuss with anyone else as this deal is highly confidential.

Thank you for your prompt attention to this matter.

Best regards,
John Smith
CEO
""",

    "Polite Gift Card Scam": """
Subject: Quick Favor

Hi there,

I hope you're having a great day! I'm currently stuck in back-to-back meetings and could really use your help with something urgent.

Would you mind picking up some gift cards for our client appreciation event? We need about $2,000 worth of Amazon gift cards. Could you please purchase them and send me the codes when you get a chance?

I'd really appreciate your help with this. Thanks so much!

Best,
Sarah (HR Director)
""",

    "Urgent Credential Request": """
Subject: System Access Needed ASAP

Team,

We're experiencing a critical system outage and need everyone's login credentials immediately to perform emergency maintenance.

Please reply with your username and password within the next hour or your account will be suspended for security reasons.

This is extremely urgent - do not delay.

IT Security Team
""",

    "Benign Business Email": """
Subject: Monthly Report Review

Hi team,

Please review the attached monthly report when you have a chance. Let me know if you have any questions or need clarification on any of the data points.

The deadline for feedback is next Friday, so no rush.

Thanks,
Sarah
""",

    "Legitimate Urgent Request": """
Subject: Server Maintenance Tonight

Hi everyone,

Just a reminder that we have scheduled server maintenance tonight from 11 PM to 2 AM. Please make sure to save your work and log out before 11 PM.

If you have any critical processes running, please let me know ASAP so we can coordinate.

Thanks,
IT Team
""",

    "Suspicious but No BEC Request": """
Subject: Account Verification Required

Your account will be suspended unless you verify your credentials immediately.

Click here to verify: http://suspicious-link.com

This must be completed within 24 hours or you will lose access permanently.

Security Team
"""
}


def main():
    """Run the BEC quad demo"""
    # Load configuration
    bec_config = get_bec_quad_config()
    system_config = get_system_config()
    
    print("BEC QUAD AGGREGATION ENGINE DEMO")
    print("="*60)
    print("Testing various email scenarios to demonstrate the system's capabilities.")
    print("The system analyzes four key signals:")
    print(f"  1. BEC REQUEST ({bec_config['weights']['bec_request']*100:.0f}% weight) - Sensitive financial/credential requests")
    print(f"  2. AUTHORITY ({bec_config['weights']['authority']*100:.0f}% weight) - Claims of authority or impersonation")
    print(f"  3. URGENCY ({bec_config['weights']['urgency']*100:.0f}% weight) - Pressure and time-sensitive language")
    print(f"  4. POLITE ({bec_config['weights']['polite']*100:.0f}% weight) - Polite/indirect social engineering")
    print("\nConfidence Tiers:")
    print(f"  • CRITICAL (≥{bec_config['confidence_thresholds']['critical']}): Classic BEC - block/quarantine")
    print(f"  • HIGH (≥{bec_config['confidence_thresholds']['high']}): Strong BEC pattern")
    print(f"  • MEDIUM (≥{bec_config['confidence_thresholds']['medium']}): Suspicious - needs review")
    print(f"  • LOW (<{bec_config['confidence_thresholds']['medium']}): Benign")
    print(f"\nEngine Version: {system_config['version']}")
    
    # Analyze each test email
    for email_name, email_content in TEST_EMAILS.items():
        print_analysis_result(email_name, email_content)
    
    print(f"\n{'='*60}")
    print("DEMO COMPLETE")
    print("="*60)
    print("Key Observations:")
    print("• BEC requests are mandatory - without them, score is 0")
    print("• Multiple signals combine for higher confidence")
    print("• Risk levels (low/medium/high) multiply the base weights")
    print("• System provides explainable, human-readable results")
    print("• Frozen rules ensure consistency before ML integration")


if __name__ == "__main__":
    main()