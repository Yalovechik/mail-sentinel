"""
ML Phishing Detection Package

This package provides machine learning-based phishing detection capabilities
using AWS SageMaker endpoints for the MailSentinel system.
"""

from .ml_phishing import invoke_sagemaker

__all__ = ['invoke_sagemaker']