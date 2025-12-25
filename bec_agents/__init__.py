#!/usr/bin/env python3
"""
BEC Agents Package
Contains all Business Email Compromise detection agents and related components.
"""

from .bec_request_detector import sensitive_request_assistant
from .polite_request_detector import polite_request_assistant
from .urgency_detector import urgency_detection_assistant
from .authority_detector import authority_detection_assistant
from .bec_quad_engine import (
    analyze_email_bec_quad,
    process_email_with_bec_quad,
    NormalizedSignal,
    aggregate_bec_quad,
    create_mailsentinel_response
)

__all__ = [
    'sensitive_request_assistant',
    'polite_request_assistant', 
    'urgency_detection_assistant',
    'authority_detection_assistant',
    'analyze_email_bec_quad',
    'process_email_with_bec_quad',
    'NormalizedSignal',
    'aggregate_bec_quad',
    'create_mailsentinel_response'
]