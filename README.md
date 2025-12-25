# MailSentinel BEC Quad Detection System

A sophisticated Business Email Compromise (BEC) detection system using AI-powered agents and rule-based aggregation.

## 🏗️ Architecture

### Core Components

- **`config.py`** - Central configuration for models, weights, and system settings
- **`bec_agents/`** - Modular BEC detection agents package
- **`email_security_orchestrator.py`** - Enhanced orchestrator combining traditional and BEC quad analysis
- **`example_usage.py`** - Usage examples and demonstrations

### BEC Agents Package (`bec_agents/`)

- **`bec_request_detector.py`** - Detects sensitive financial/credential requests
- **`polite_request_detector.py`** - Identifies polite social engineering tactics  
- **`urgency_detector.py`** - Recognizes pressure and time-sensitive language
- **`authority_detector.py`** - Spots authority claims and impersonation
- **`bec_quad_engine.py`** - Core aggregation engine implementing the BEC quad methodology
- **`bec_quad_demo.py`** - Interactive demonstration with test scenarios
- **`test_bec_quad_engine.py`** - Comprehensive test suite

## 🎯 BEC Quad Methodology

The system analyzes four key signals with frozen weights (pre-ML):

| Signal | Weight | Description |
|--------|--------|-------------|
| **BEC Request** | 40% | Sensitive financial/credential requests (mandatory) |
| **Authority** | 25% | Claims of authority or impersonation |
| **Urgency** | 20% | Pressure and time-sensitive language |
| **Polite** | 15% | Polite/indirect social engineering |

### Confidence Tiers

- **CRITICAL** (≥0.85): Classic BEC - block/quarantine
- **HIGH** (≥0.65): Strong BEC pattern  
- **MEDIUM** (≥0.45): Suspicious - needs review
- **LOW** (<0.45): Benign

### Risk Multipliers

- **Low**: 0.5x weight
- **Medium**: 1.0x weight  
- **High**: 1.2x weight

## 🚀 Quick Start

### Basic Usage

```python
from bec_agents import analyze_email_bec_quad

# Analyze an email
result = analyze_email_bec_quad(email_content)

print(f"Verdict: {result['verdict']['label']} - {result['verdict']['confidence']}")
print(f"Score: {result['verdict']['score']}")
print(f"Explanation: {result['expert_analysis']['explanation']}")
```

### Configuration

```python
from config import get_model, update_model_globally, get_bec_quad_config

# Check current model
current_model = get_model()  # Default: us.amazon.nova-pro-v1:0

# Change model globally
update_model_globally("claude-3-5-sonnet-20241022")

# Get BEC quad configuration
config = get_bec_quad_config()
print(config['weights'])  # {'bec_request': 0.4, 'authority': 0.25, ...}
```

### Comprehensive Analysis

```python
from email_security_orchestrator import EnhancedEmailOrchestrator

orchestrator = EnhancedEmailOrchestrator()
results = orchestrator.analyze_email_comprehensive(email_content)
primary_verdict = orchestrator.get_primary_verdict(results)
```

## 🧪 Testing

Run the test suite:
```bash
python3 -m bec_agents.test_bec_quad_engine
```

Run the interactive demo:
```bash
python3 -m bec_agents.bec_quad_demo
```

Run usage examples:
```bash
python3 example_usage.py
```

## 📊 Response Format

The system returns a standardized MailSentinel response:

```json
{
  "verdict": {
    "label": "malicious",
    "confidence": "high", 
    "score": 0.78
  },
  "expert_analysis": {
    "bec_quad_triggered": true,
    "pattern": ["bec_request", "urgency", "polite"],
    "explanation": "The email combines a sensitive request, urgent language, and polite phrasing, which is characteristic of Business Email Compromise."
  },
  "signals": [
    {
      "signal": "bec_request",
      "present": true,
      "risk_level": "high",
      "reason": "Requests a wire transfer"
    }
  ],
  "engine": {
    "version": "mailsentinel-rules-v1",
    "explainable": true,
    "ml_used": false
  }
}
```

## ⚙️ Configuration Options

### Available Models

- `default`: us.amazon.nova-pro-v1:0
- `fast`: us.amazon.nova-lite-v1:0  
- `premium`: us.amazon.nova-pro-v1:0
- `anthropic`: claude-3-5-sonnet-20241022
- `openai`: gpt-4o

### Customization

All weights, thresholds, and model configurations are centralized in `config.py` for easy customization.

## 🔒 Key Features

- **Explainable AI**: Every decision includes human-readable reasoning
- **Frozen Rules**: Pre-ML system ensures consistency before machine learning integration
- **Modular Design**: Easy to extend with new detection agents
- **Central Configuration**: Single source of truth for all settings
- **Comprehensive Testing**: Full test coverage with multiple scenarios
- **Fail-Safe Design**: Graceful error handling with safe defaults

## 📈 Performance

The system correctly identifies:
- ✅ Classic BEC patterns (CEO wire transfer requests)
- ✅ Gift card scams with authority impersonation  
- ✅ Credential harvesting with urgency tactics
- ✅ Benign business communications
- ✅ Legitimate urgent requests

## 🛡️ Security

- Content filtering integration with Strands AI
- Safe fallback responses for blocked content
- No sensitive data logging
- Configurable confidence thresholds for different risk tolerances

## 📝 Requirements

- Python 3.8+
- Strands Agents framework
- Pydantic 2.0+

See `requirements.txt` for complete dependencies.

## 🤝 Contributing

The system is designed for easy extension:

1. Add new detection agents in `bec_agents/`
2. Update the aggregation logic in `bec_quad_engine.py`
3. Modify weights and thresholds in `config.py`
4. Add tests in `test_bec_quad_engine.py`

## 📄 License

This project implements the BEC Quad methodology for email security analysis.