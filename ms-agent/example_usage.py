#!/usr/bin/env python3
"""
Example usage of the BEC Quad Detection System
Demonstrates how to use the system with the new modular structure.
"""

from bec_agents import analyze_email_bec_quad
from email_security_orchestrator import EnhancedEmailOrchestrator
from config import get_model, update_model_globally, get_bec_quad_config


def simple_bec_analysis_example():
    """Simple example using the BEC quad system directly"""
    print("=== Simple BEC Analysis Example ===")
    
    test_email = """
    Subject: Urgent Payment Required
    
    Hi,
    
    Could you please process a wire transfer of $15,000 to our new vendor immediately? 
    This is time-sensitive and confidential.
    
    Thanks,
    John (CEO)
    """
    
    # Analyze the email
    result = analyze_email_bec_quad(test_email)
    
    # Print results
    print(f"Verdict: {result['verdict']['label'].upper()} - {result['verdict']['confidence'].upper()}")
    print(f"Score: {result['verdict']['score']}")
    print(f"Pattern: {', '.join(result['expert_analysis']['pattern'])}")
    print(f"Explanation: {result['expert_analysis']['explanation']}")
    print()


def comprehensive_analysis_example():
    """Example using the comprehensive orchestrator"""
    print("=== Comprehensive Analysis Example ===")
    
    test_email = """
    Subject: Monthly Report
    
    Hi team,
    
    Please review the attached monthly report when you have time.
    Let me know if you have any questions.
    
    Thanks,
    Sarah
    """
    
    # Create orchestrator
    orchestrator = EnhancedEmailOrchestrator()
    
    # Run comprehensive analysis
    results = orchestrator.analyze_email_comprehensive(test_email)
    
    # Get primary verdict
    primary_verdict = orchestrator.get_primary_verdict(results)
    
    print(f"Method: {primary_verdict['method']}")
    print(f"Verdict: {primary_verdict['verdict']['label'].upper()}")
    print(f"Explanation: {primary_verdict['explanation']}")
    print()


def configuration_example():
    """Example of using the configuration system"""
    print("=== Configuration Example ===")
    
    # Show current configuration
    config = get_bec_quad_config()
    print("Current BEC Quad Configuration:")
    print(f"  Weights: {config['weights']}")
    print(f"  Risk Multipliers: {config['risk_multipliers']}")
    print(f"  Confidence Thresholds: {config['confidence_thresholds']}")
    
    # Show current model
    current_model = get_model()
    print(f"Current Model: {current_model}")
    
    # Example of changing model globally (commented out to avoid actual change)
    # update_model_globally("claude-3-5-sonnet-20241022")
    # print(f"Updated Model: {get_model()}")
    print()


def batch_analysis_example():
    """Example of analyzing multiple emails"""
    print("=== Batch Analysis Example ===")
    
    test_emails = [
        {
            "id": "email_1",
            "content": "Please review this document when convenient. Thanks!"
        },
        {
            "id": "email_2", 
            "content": "URGENT: Wire $50,000 immediately to account 123456. CEO approval required."
        },
        {
            "id": "email_3",
            "content": "Could you please help me with a quick gift card purchase? $500 Amazon cards needed ASAP. Thanks! - HR Manager"
        }
    ]
    
    results = []
    for email in test_emails:
        result = analyze_email_bec_quad(email["content"])
        results.append({
            "id": email["id"],
            "verdict": result["verdict"]["label"],
            "confidence": result["verdict"]["confidence"],
            "score": result["verdict"]["score"]
        })
    
    # Print summary
    print("Batch Analysis Results:")
    for result in results:
        print(f"  {result['id']}: {result['verdict'].upper()} - {result['confidence'].upper()} ({result['score']})")
    print()


if __name__ == "__main__":
    print("BEC Quad Detection System - Usage Examples")
    print("=" * 50)
    
    # Run all examples
    simple_bec_analysis_example()
    comprehensive_analysis_example()
    configuration_example()
    batch_analysis_example()
    
    print("All examples completed successfully!")