#!/usr/bin/env python3
"""
Enhanced Email Security Orchestrator with BEC Quad Integration.
Combines traditional phishing detection with specialized BEC quad analysis.
"""

from dataclasses import dataclass
from typing import Dict, Any, List, Optional
import logging
from strands import Agent, tool
from bec_agents.bec_quad_engine import process_email_with_bec_quad, analyze_email_bec_quad
from config import get_model, get_system_config

logger = logging.getLogger(__name__)

# AI-driven confidence scoring prompt
CONFIDENCE_SCORER_PROMPT = """
You are an expert cybersecurity analyst specializing in phishing and BEC detection.

Your task is to analyze the combined results from multiple security components and provide an intelligent confidence assessment.

You will receive analysis results from:
- ML classifier (machine learning phishing detection)
- URL analysis (link safety and reputation)
- Sensitive request detection (financial/credential requests)
- Polite request detection (social engineering patterns)
- Short email risk assessment (structure analysis)
- Domain reputation (threat intelligence)
- Manual baseline assessment (for consistency validation)

Your job:
1. Intelligently interpret each component's results
2. Consider the context and relationships between findings
3. Weigh the significance of each component based on the specific email content
4. Provide a comprehensive confidence assessment
5. Stay reasonably close to the manual baseline unless you have strong evidence to deviate

IMPORTANT VALIDATION RULES:
- Your confidence score should typically be within ±0.3 of the manual baseline
- Only deviate significantly if you have strong evidence (e.g., multiple high-risk indicators the manual system missed)
- Explain any significant deviations from the manual baseline in your reasoning

Output STRICTLY in JSON format:
{
  "overall_confidence": 0.0-1.0,
  "is_phishing": true|false,
  "risk_level": "low" | "medium" | "high",
  "key_indicators": ["indicator1", "indicator2", ...],
  "reasoning": "detailed explanation of your assessment and any deviations from manual baseline",
  "component_weights": {
    "ml_classifier": 0.0-1.0,
    "url_analysis": 0.0-1.0,
    "sensitive_request": 0.0-1.0,
    "polite_request": 0.0-1.0,
    "short_email_risk": 0.0-1.0
  }
}

Consider these factors:
- Multiple suspicious indicators increase confidence
- High-risk URLs are strong phishing indicators
- Sensitive requests combined with other indicators are very suspicious
- Context matters - legitimate business emails may have some risk indicators
- Failed analysis components should not heavily influence the score
- Consistency with manual baseline is important for system reliability
"""


@dataclass
class ConfidenceScoreResult:
    """Result from confidence scoring analysis"""
    overall_confidence: float  # 0-1 score (higher = more likely phishing)
    is_phishing: bool
    risk_level: str  # "low", "medium", "high"
    component_scores: Dict[str, float]
    reasoning: str


class ConfidenceScorer:
    """
    Combines analysis results from multiple components using weighted algorithms.
    Implements requirements 3.1, 3.2, 3.3, 3.4, 3.5 from the enhanced phishing detector spec.
    """
    
    def __init__(self, weights: Optional[Dict[str, float]] = None, ai_validation_threshold: float = 0.3):
        """
        Initialize confidence scorer with component weights.
        
        Args:
            weights: Dictionary of component weights. If None, uses default weights.
            ai_validation_threshold: Maximum allowed difference between AI and manual scores (default: 0.3)
        """
        # Default weights based on component reliability and importance
        self.default_weights = {
            'ml_classifier': 0.35,      # ML model is typically most reliable
            'url_analysis': 0.25,       # URL analysis is very important for phishing
            'sensitive_request': 0.20,  # BEC detection is critical
            'polite_request': 0.10,     # Behavioral analysis adds context
            'short_email_risk': 0.10,   # Structure analysis is supplementary
            'header_validation': 0.0    # Not implemented yet, so weight is 0
        }
        
        self.weights = weights if weights is not None else self.default_weights.copy()
        self.ai_validation_threshold = ai_validation_threshold
        
        # Ensure weights sum to 1.0 for proper normalization
        self._normalize_weights()
    
    def _normalize_weights(self):
        """Normalize weights to sum to 1.0"""
        total_weight = sum(self.weights.values())
        if total_weight > 0:
            for component in self.weights:
                self.weights[component] = self.weights[component] / total_weight
        else:
            # If all weights are 0, distribute equally among available components
            num_components = len(self.weights)
            for component in self.weights:
                self.weights[component] = 1.0 / num_components
    
    def extract_component_scores(self, analysis_results: Dict[str, Any]) -> Dict[str, float]:
        """
        Extract normalized scores (0-1) from each analysis component.
        
        Args:
            analysis_results: Combined results from orchestrator
            
        Returns:
            Dictionary of component names to normalized scores (0-1)
        """
        component_scores = {}
        
        # ML Classifier Score
        if 'ml_classifier' in analysis_results:
            ml_result = analysis_results['ml_classifier']
            if 'error' not in ml_result:
                # Assume ML classifier returns a score or probability
                # For now, simulate based on presence of classification
                component_scores['ml_classifier'] = 0.3  # Default moderate risk
            else:
                component_scores['ml_classifier'] = 0.0  # Failed component
        
        # URL Analysis Score
        if 'url_analysis' in analysis_results:
            url_result = analysis_results['url_analysis']
            if 'error' not in url_result and 'summary' in url_result:
                summary = url_result['summary']
                total_urls = summary.get('total_urls', 0)
                
                if total_urls == 0:
                    component_scores['url_analysis'] = 0.0  # No URLs = no risk from URLs
                else:
                    suspicious_urls = summary.get('suspicious_urls', 0)
                    high_risk_urls = summary.get('high_risk_urls', 0)
                    
                    # Calculate URL risk score
                    # High risk URLs contribute more to the score
                    url_risk_score = (suspicious_urls * 0.5 + high_risk_urls * 1.0) / total_urls
                    component_scores['url_analysis'] = min(1.0, url_risk_score)
            else:
                component_scores['url_analysis'] = 0.0
        
        # Sensitive Request Score
        if 'sensitive_request' in analysis_results:
            sensitive_result = analysis_results['sensitive_request']
            if 'error' not in sensitive_result:
                is_sensitive = sensitive_result.get('is_sensitive_request', False)
                risk_level = sensitive_result.get('risk_level', 'low')
                
                if is_sensitive:
                    risk_scores = {'low': 0.3, 'medium': 0.6, 'high': 0.9}
                    component_scores['sensitive_request'] = risk_scores.get(risk_level, 0.3)
                else:
                    component_scores['sensitive_request'] = 0.0
            else:
                component_scores['sensitive_request'] = 0.0
        
        # Polite Request Score
        if 'polite_request' in analysis_results:
            polite_result = analysis_results['polite_request']
            if 'error' not in polite_result:
                is_polite = polite_result.get('is_polite_request', False)
                risk_level = polite_result.get('risk_level', 'low')
                
                if is_polite:
                    risk_scores = {'low': 0.2, 'medium': 0.4, 'high': 0.7}
                    component_scores['polite_request'] = risk_scores.get(risk_level, 0.2)
                else:
                    component_scores['polite_request'] = 0.0
            else:
                component_scores['polite_request'] = 0.0
        
        # Short Email Risk Score
        if 'short_email_risk' in analysis_results:
            short_result = analysis_results['short_email_risk']
            if 'error' not in short_result:
                is_short = short_result.get('is_short', False)
                risk_level = short_result.get('risk_level', 'low')
                
                if is_short:
                    risk_scores = {'low': 0.1, 'medium': 0.3, 'high': 0.5}
                    component_scores['short_email_risk'] = risk_scores.get(risk_level, 0.1)
                else:
                    component_scores['short_email_risk'] = 0.0
            else:
                component_scores['short_email_risk'] = 0.0
        
        # Header Validation Score (placeholder for future implementation)
        if 'header_validation' in analysis_results:
            header_result = analysis_results['header_validation']
            if 'error' not in header_result:
                # Placeholder logic for header validation
                component_scores['header_validation'] = 0.0
            else:
                component_scores['header_validation'] = 0.0
        
        return component_scores
    
    def calculate_weighted_confidence(self, component_scores: Dict[str, float]) -> float:
        """
        Calculate weighted confidence score from component scores.
        
        Args:
            component_scores: Dictionary of component scores (0-1)
            
        Returns:
            Weighted confidence score (0-1)
        """
        weighted_sum = 0.0
        total_weight = 0.0
        
        for component, score in component_scores.items():
            if component in self.weights:
                weight = self.weights[component]
                weighted_sum += score * weight
                total_weight += weight
        
        # Normalize by actual total weight (handles missing components)
        if total_weight > 0:
            return weighted_sum / total_weight
        else:
            return 0.0
    
    def determine_risk_level(self, confidence_score: float) -> str:
        """
        Determine risk level based on confidence score.
        
        Args:
            confidence_score: Overall confidence score (0-1)
            
        Returns:
            Risk level string: "low", "medium", or "high"
        """
        if confidence_score >= 0.7:
            return "high"
        elif confidence_score >= 0.4:
            return "medium"
        else:
            return "low"
    
    def generate_reasoning(self, component_scores: Dict[str, float], 
                          analysis_results: Dict[str, Any]) -> str:
        """
        Generate detailed reasoning for the confidence score.
        
        Args:
            component_scores: Dictionary of component scores
            analysis_results: Original analysis results
            
        Returns:
            Detailed reasoning string
        """
        reasoning_parts = []
        
        # Sort components by their contribution (score * weight)
        contributions = []
        for component, score in component_scores.items():
            if component in self.weights and score > 0:
                contribution = score * self.weights[component]
                contributions.append((component, score, contribution))
        
        contributions.sort(key=lambda x: x[2], reverse=True)
        
        if not contributions:
            return "No significant risk indicators detected across all analysis components."
        
        reasoning_parts.append("Risk assessment based on:")
        
        for component, score, contribution in contributions:
            component_name = component.replace('_', ' ').title()
            percentage = contribution * 100
            
            # Add specific details from each component
            details = self._get_component_details(component, analysis_results)
            reasoning_parts.append(f"• {component_name}: {score:.2f} confidence ({percentage:.1f}% weight) - {details}")
        
        return " ".join(reasoning_parts)
    
    def _get_component_details(self, component: str, analysis_results: Dict[str, Any]) -> str:
        """Get specific details from a component's analysis results"""
        if component not in analysis_results:
            return "No data available"
        
        result = analysis_results[component]
        
        if component == 'url_analysis':
            if 'summary' in result:
                summary = result['summary']
                total = summary.get('total_urls', 0)
                suspicious = summary.get('suspicious_urls', 0)
                high_risk = summary.get('high_risk_urls', 0)
                return f"{suspicious} suspicious URLs out of {total} total ({high_risk} high risk)"
            return "URL analysis completed"
        
        elif component == 'sensitive_request':
            if result.get('is_sensitive_request'):
                category = result.get('category', 'unknown')
                return f"Sensitive {category} request detected"
            return "No sensitive requests detected"
        
        elif component == 'polite_request':
            if result.get('is_polite_request'):
                return "Polite phrasing detected (potential social engineering)"
            return "No polite request patterns detected"
        
        elif component == 'short_email_risk':
            if result.get('is_short'):
                return "Unusually short email structure detected"
            return "Normal email length and structure"
        
        elif component == 'ml_classifier':
            if 'error' not in result:
                return "ML classification completed"
            return f"ML classifier error: {result.get('error', 'unknown')}"
        
        return "Analysis completed"
    
    def score_confidence_with_ai(self, analysis_results: Dict[str, Any]) -> ConfidenceScoreResult:
        """
        AI-driven confidence scoring with manual validation for consistency.
        Always computes both AI and manual scores, validates they're reasonably close.
        
        Args:
            analysis_results: Combined results from all analysis components
            
        Returns:
            ConfidenceScoreResult with validated AI-driven assessment
        """
        # ALWAYS compute manual score first as baseline
        manual_result = self.score_confidence_manual(analysis_results)
        
        try:
            # Create AI agent for confidence scoring
            confidence_agent = Agent(system_prompt=CONFIDENCE_SCORER_PROMPT)
            
            # Prepare analysis summary for the AI agent, including manual baseline
            analysis_summary = {
                "ml_classifier": analysis_results.get("ml_classifier", {}),
                "url_analysis": analysis_results.get("url_analysis", {}),
                "sensitive_request": analysis_results.get("sensitive_request", {}),
                "polite_request": analysis_results.get("polite_request", {}),
                "short_email_risk": analysis_results.get("short_email_risk", {}),
                "domain_reputation": analysis_results.get("domain_reputation", {}),
                "manual_baseline": {
                    "confidence": manual_result.overall_confidence,
                    "risk_level": manual_result.risk_level,
                    "is_phishing": manual_result.is_phishing
                }
            }
            
            # Create prompt for AI analysis with validation instructions
            ai_prompt = f"""
            Please analyze these phishing detection results and provide a confidence assessment.
            
            IMPORTANT: A manual baseline assessment has been computed: {manual_result.overall_confidence:.3f} confidence, {manual_result.risk_level} risk.
            Your AI assessment should be within ±0.3 of the manual baseline unless you have strong evidence to deviate.
            
            Analysis Results:
            {analysis_summary}
            
            Provide your assessment in the specified JSON format, explaining any significant deviations from the manual baseline.
            """
            
            # Get AI assessment
            ai_response = confidence_agent(ai_prompt)
            
            # Parse AI response
            if hasattr(ai_response, 'json') and callable(ai_response.json):
                ai_result = ai_response.json()
            elif isinstance(ai_response, str):
                import json
                ai_result = json.loads(ai_response)
            else:
                ai_result = ai_response
            
            # Validate AI result structure
            if not isinstance(ai_result, dict):
                raise ValueError("AI response is not a dictionary")
            
            # Extract AI assessment with fallbacks
            ai_confidence = ai_result.get("overall_confidence", manual_result.overall_confidence)
            ai_is_phishing = ai_result.get("is_phishing", manual_result.is_phishing)
            ai_risk_level = ai_result.get("risk_level", manual_result.risk_level)
            key_indicators = ai_result.get("key_indicators", [])
            ai_reasoning = ai_result.get("reasoning", "AI analysis completed")
            ai_weights = ai_result.get("component_weights", {})
            
            # Validate confidence score range
            ai_confidence = max(0.0, min(1.0, float(ai_confidence)))
            
            # Validate risk level
            if ai_risk_level not in ["low", "medium", "high"]:
                ai_risk_level = manual_result.risk_level
            
            # VALIDATION: Check if AI and manual scores are reasonably close
            confidence_diff = abs(ai_confidence - manual_result.overall_confidence)
            max_allowed_diff = self.ai_validation_threshold  # Use configurable threshold
            
            final_confidence = ai_confidence
            final_is_phishing = ai_is_phishing
            final_risk_level = ai_risk_level
            validation_note = ""
            
            if confidence_diff > max_allowed_diff:
                # AI deviated too much, use constrained AI score
                if ai_confidence > manual_result.overall_confidence:
                    final_confidence = min(ai_confidence, manual_result.overall_confidence + max_allowed_diff)
                else:
                    final_confidence = max(ai_confidence, manual_result.overall_confidence - max_allowed_diff)
                
                # Recalculate derived values based on constrained confidence
                final_is_phishing = final_confidence >= 0.5
                final_risk_level = self.determine_risk_level(final_confidence)
                
                validation_note = f" [AI score {ai_confidence:.3f} constrained to {final_confidence:.3f} for consistency (threshold: ±{max_allowed_diff})]"
                logger.warning(f"AI confidence score {ai_confidence:.3f} deviated too much from manual {manual_result.overall_confidence:.3f}, constrained to {final_confidence:.3f}")
            else:
                validation_note = f" [AI score {ai_confidence:.3f} validated against manual {manual_result.overall_confidence:.3f}]"
            
            # Use AI weights if provided and reasonable
            component_scores = manual_result.component_scores
            if ai_weights:
                # Validate AI weights are reasonable (not too extreme)
                weights_reasonable = all(0.0 <= weight <= 1.0 for weight in ai_weights.values())
                if weights_reasonable:
                    # Create a copy of the scorer with AI weights for component scoring
                    temp_scorer = ConfidenceScorer(weights=ai_weights)
                    component_scores = temp_scorer.extract_component_scores(analysis_results)
            
            # Combine AI reasoning with validation info
            final_reasoning = f"AI Assessment: {ai_reasoning}. Key indicators: {', '.join(key_indicators) if key_indicators else 'None detected'}{validation_note}"
            
            return ConfidenceScoreResult(
                overall_confidence=final_confidence,
                is_phishing=final_is_phishing,
                risk_level=final_risk_level,
                component_scores=component_scores,
                reasoning=final_reasoning
            )
            
        except Exception as e:
            logger.error(f"AI confidence scoring failed: {e}")
            # Return manual result with note about AI failure
            return ConfidenceScoreResult(
                overall_confidence=manual_result.overall_confidence,
                is_phishing=manual_result.is_phishing,
                risk_level=manual_result.risk_level,
                component_scores=manual_result.component_scores,
                reasoning=f"Manual Assessment (AI failed): {manual_result.reasoning}"
            )
    
    def score_confidence_manual(self, analysis_results: Dict[str, Any]) -> ConfidenceScoreResult:
        """
        Manual confidence scoring using hardcoded rules (fallback method).
        
        Args:
            analysis_results: Combined results from all analysis components
            
        Returns:
            ConfidenceScoreResult with manual assessment
        """
        try:
            # Extract component scores
            component_scores = self.extract_component_scores(analysis_results)
            
            # Calculate weighted confidence
            overall_confidence = self.calculate_weighted_confidence(component_scores)
            
            # Determine risk level and phishing classification
            risk_level = self.determine_risk_level(overall_confidence)
            is_phishing = overall_confidence >= 0.5  # Threshold for phishing classification
            
            # Generate detailed reasoning
            reasoning = self.generate_reasoning(component_scores, analysis_results)
            
            return ConfidenceScoreResult(
                overall_confidence=overall_confidence,
                is_phishing=is_phishing,
                risk_level=risk_level,
                component_scores=component_scores,
                reasoning=f"Manual Assessment: {reasoning}"
            )
            
        except Exception as e:
            logger.error(f"Error in manual confidence scoring: {e}")
            # Return safe default values
            return ConfidenceScoreResult(
                overall_confidence=0.0,
                is_phishing=False,
                risk_level="low",
                component_scores={},
                reasoning=f"Confidence scoring failed: {str(e)}"
            )
    def score_confidence(self, analysis_results: Dict[str, Any], use_ai: bool = True) -> ConfidenceScoreResult:
        """
        Main method to calculate confidence score from analysis results.
        
        Args:
            analysis_results: Combined results from all analysis components
            use_ai: Whether to use AI-driven scoring (default: True)
            
        Returns:
            ConfidenceScoreResult with overall assessment
        """
        if use_ai:
            return self.score_confidence_with_ai(analysis_results)
        else:
            return self.score_confidence_manual(analysis_results)


def create_confidence_scorer(custom_weights: Optional[Dict[str, float]] = None, 
                           ai_validation_threshold: float = 0.3) -> ConfidenceScorer:
    """
    Factory function to create a confidence scorer with optional custom weights and validation threshold.
    
    Args:
        custom_weights: Optional custom weights for components
        ai_validation_threshold: Maximum allowed difference between AI and manual scores
        
    Returns:
        Configured ConfidenceScorer instance
    """
    return ConfidenceScorer(weights=custom_weights, ai_validation_threshold=ai_validation_threshold)


# Convenience function for direct scoring
def score_analysis_confidence(analysis_results: Dict[str, Any], 
                            custom_weights: Optional[Dict[str, float]] = None,
                            use_ai: bool = True,
                            ai_validation_threshold: float = 0.3) -> ConfidenceScoreResult:
    """
    Convenience function to score confidence from analysis results.
    
    Args:
        analysis_results: Combined results from orchestrator
        custom_weights: Optional custom component weights
        use_ai: Whether to use AI-driven scoring (default: True)
        ai_validation_threshold: Maximum allowed difference between AI and manual scores
        
    Returns:
        ConfidenceScoreResult
    """
    scorer = create_confidence_scorer(custom_weights, ai_validation_threshold)
    return scorer.score_confidence(analysis_results, use_ai=use_ai)


class EnhancedEmailOrchestrator:
    """
    Enhanced orchestrator that combines traditional phishing detection with BEC quad analysis.
    Provides both legacy confidence scoring and modern BEC quad assessment.
    """
    
    def __init__(self, confidence_scorer: Optional[ConfidenceScorer] = None):
        """
        Initialize enhanced orchestrator.
        
        Args:
            confidence_scorer: Optional confidence scorer for legacy analysis
        """
        self.confidence_scorer = confidence_scorer or ConfidenceScorer()
    
    def analyze_email_comprehensive(self, email_body: str, use_bec_quad: bool = True) -> Dict[str, Any]:
        """
        Comprehensive email analysis using both traditional and BEC quad methods.
        
        Args:
            email_body: Raw email body text
            use_bec_quad: Whether to use BEC quad analysis (default: True)
            
        Returns:
            Dictionary containing both traditional and BEC quad analysis results
        """
        try:
            # Import analysis functions
            from bec_agents.bec_request_detector import sensitive_request_assistant
            from bec_agents.polite_request_detector import polite_request_assistant
            from bec_agents.urgency_detector import urgency_detection_assistant
            from bec_agents.authority_detector import authority_detection_assistant
            
            # Run individual agent analyses
            bec_result = sensitive_request_assistant(email_body)
            polite_result = polite_request_assistant(email_body)
            urgency_result = urgency_detection_assistant(email_body)
            authority_result = authority_detection_assistant(email_body)
            
            # Prepare results dictionary
            results = {
                "email_analysis": {
                    "sensitive_request": bec_result,
                    "polite_request": polite_result,
                    "urgency_analysis": urgency_result,
                    "authority_analysis": authority_result
                }
            }
            
            # Add BEC quad analysis if requested
            if use_bec_quad:
                bec_quad_response = process_email_with_bec_quad(
                    bec_result, polite_result, urgency_result, authority_result
                )
                results["bec_quad_analysis"] = bec_quad_response
            
            # Add traditional confidence scoring for comparison
            analysis_results = {
                "sensitive_request": bec_result,
                "polite_request": polite_result,
                "urgency_analysis": urgency_result,
                "authority_analysis": authority_result
            }
            
            traditional_confidence = self.confidence_scorer.score_confidence(analysis_results, use_ai=False)
            results["traditional_confidence"] = {
                "overall_confidence": traditional_confidence.overall_confidence,
                "is_phishing": traditional_confidence.is_phishing,
                "risk_level": traditional_confidence.risk_level,
                "reasoning": traditional_confidence.reasoning
            }
            
            return results
            
        except Exception as e:
            logger.error(f"Comprehensive email analysis failed: {e}")
            return {
                "error": str(e),
                "email_analysis": {},
                "bec_quad_analysis": None,
                "traditional_confidence": None
            }
    
    def get_primary_verdict(self, analysis_results: Dict[str, Any]) -> Dict[str, Any]:
        """
        Extract primary verdict from comprehensive analysis results.
        Prioritizes BEC quad analysis if available, falls back to traditional confidence.
        
        Args:
            analysis_results: Results from analyze_email_comprehensive
            
        Returns:
            Primary verdict dictionary
        """
        # Prioritize BEC quad analysis
        if "bec_quad_analysis" in analysis_results and analysis_results["bec_quad_analysis"]:
            bec_analysis = analysis_results["bec_quad_analysis"]
            return {
                "method": "bec_quad",
                "verdict": bec_analysis["verdict"],
                "explanation": bec_analysis["expert_analysis"]["explanation"],
                "pattern": bec_analysis["expert_analysis"]["pattern"],
                "triggered": bec_analysis["expert_analysis"]["bec_quad_triggered"]
            }
        
        # Fall back to traditional confidence scoring
        elif "traditional_confidence" in analysis_results and analysis_results["traditional_confidence"]:
            trad_analysis = analysis_results["traditional_confidence"]
            return {
                "method": "traditional",
                "verdict": {
                    "label": "malicious" if trad_analysis["is_phishing"] else "benign",
                    "confidence": trad_analysis["risk_level"],
                    "score": trad_analysis["overall_confidence"]
                },
                "explanation": trad_analysis["reasoning"],
                "pattern": [],
                "triggered": trad_analysis["is_phishing"]
            }
        
        # Safe fallback
        else:
            return {
                "method": "fallback",
                "verdict": {
                    "label": "benign",
                    "confidence": "low",
                    "score": 0.0
                },
                "explanation": "Analysis failed - defaulting to benign",
                "pattern": [],
                "triggered": False
            }


@tool
def analyze_email_with_bec_quad(email_body: str) -> dict:
    """
    Analyze an email using the BEC quad system.
    
    Args:
        email_body: Raw email body text
        
    Returns:
        Complete BEC quad analysis in MailSentinel format
    """
    try:
        return analyze_email_bec_quad(email_body)
    except Exception as e:
        logger.error(f"BEC quad analysis failed: {e}")
        return {
            "error": str(e),
            "verdict": {"label": "benign", "confidence": "low", "score": 0.0},
            "expert_analysis": {"bec_quad_triggered": False, "pattern": [], "explanation": f"Analysis failed: {str(e)}"},
            "signals": [],
            "engine": {"version": "mailsentinel-rules-v1", "explainable": True, "ml_used": False}
        }


@tool
def comprehensive_email_analysis(email_body: str, include_traditional: bool = True) -> dict:
    """
    Comprehensive email analysis using both BEC quad and traditional methods.
    
    Args:
        email_body: Raw email body text
        include_traditional: Whether to include traditional confidence scoring
        
    Returns:
        Dictionary with comprehensive analysis results
    """
    orchestrator = EnhancedEmailOrchestrator()
    return orchestrator.analyze_email_comprehensive(email_body, use_bec_quad=True)


# Convenience function for quick BEC quad analysis
def quick_bec_analysis(email_body: str) -> str:
    """
    Quick BEC analysis returning a simple verdict string.
    
    Args:
        email_body: Raw email body text
        
    Returns:
        Simple verdict string (e.g., "MALICIOUS - HIGH CONFIDENCE")
    """
    try:
        result = analyze_email_bec_quad(email_body)
        verdict = result["verdict"]
        return f"{verdict['label'].upper()} - {verdict['confidence'].upper()} CONFIDENCE"
    except Exception as e:
        return f"ANALYSIS FAILED: {str(e)}"


# Example usage and testing
if __name__ == "__main__":
    # Test the enhanced orchestrator
    test_email = """
    Subject: Urgent Wire Transfer Required
    
    Hi,
    
    I hope this finds you well. I'm currently in meetings and need your immediate assistance with a confidential wire transfer.
    
    Could you please arrange to transfer $25,000 to our new vendor account by end of day? This is time-sensitive.
    
    Please handle this personally.
    
    Best regards,
    John Smith
    CEO
    """
    
    print("Testing Enhanced Email Orchestrator...")
    print("=" * 60)
    
    # Test BEC quad analysis
    print("BEC Quad Analysis:")
    bec_result = analyze_email_with_bec_quad(test_email)
    print(f"Verdict: {bec_result['verdict']}")
    print(f"Pattern: {bec_result['expert_analysis']['pattern']}")
    print(f"Explanation: {bec_result['expert_analysis']['explanation']}")
    
    print("\n" + "=" * 60)
    
    # Test comprehensive analysis
    print("Comprehensive Analysis:")
    orchestrator = EnhancedEmailOrchestrator()
    comp_result = orchestrator.analyze_email_comprehensive(test_email)
    primary_verdict = orchestrator.get_primary_verdict(comp_result)
    print(f"Primary Method: {primary_verdict['method']}")
    print(f"Primary Verdict: {primary_verdict['verdict']}")
    print(f"Explanation: {primary_verdict['explanation']}")
    
    print("\n" + "=" * 60)
    
    # Test quick analysis
    print("Quick Analysis:")
    quick_result = quick_bec_analysis(test_email)
    print(f"Quick Verdict: {quick_result}")