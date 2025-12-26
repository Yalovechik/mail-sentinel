#!/bin/bash

# MailSentinel Log Monitor Script

ENVIRONMENT=${1:-sandbox}
FUNCTION_NAME="ms-mail-sentinel-email-processor-${ENVIRONMENT}"
LOG_GROUP="/aws/lambda/${FUNCTION_NAME}"

echo "🔍 MailSentinel Log Monitor"
echo "=========================="
echo "Environment: $ENVIRONMENT"
echo "Function: $FUNCTION_NAME"
echo "Log Group: $LOG_GROUP"
echo ""

# Check if AWS CLI is available
if ! command -v aws &> /dev/null; then
    echo "❌ AWS CLI not found. Please install AWS CLI first."
    exit 1
fi

# Function to show recent logs
show_recent_logs() {
    echo "📋 Recent logs (last 10 minutes):"
    echo "--------------------------------"
    
    aws logs filter-log-events \
        --log-group-name "$LOG_GROUP" \
        --start-time $(( $(date +%s) * 1000 - 600000 )) \
        --query 'events[*].[timestamp,message]' \
        --output table
}

# Function to follow logs in real-time
follow_logs() {
    echo "📡 Following logs in real-time (Ctrl+C to stop):"
    echo "-----------------------------------------------"
    
    aws logs tail "$LOG_GROUP" --follow
}

# Function to search for specific patterns
search_logs() {
    local pattern=$1
    echo "🔍 Searching for pattern: $pattern"
    echo "--------------------------------"
    
    aws logs filter-log-events \
        --log-group-name "$LOG_GROUP" \
        --start-time $(( $(date +%s) * 1000 - 3600000 )) \
        --filter-pattern "$pattern" \
        --query 'events[*].[timestamp,message]' \
        --output table
}

# Function to show function metrics
show_metrics() {
    echo "📊 Lambda Function Metrics (last hour):"
    echo "-------------------------------------"
    
    # Get function configuration
    aws lambda get-function \
        --function-name "$FUNCTION_NAME" \
        --query 'Configuration.[FunctionName,State,LastModified,MemorySize,Timeout]' \
        --output table
    
    echo ""
    echo "Recent invocations:"
    aws cloudwatch get-metric-statistics \
        --namespace AWS/Lambda \
        --metric-name Invocations \
        --dimensions Name=FunctionName,Value="$FUNCTION_NAME" \
        --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
        --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
        --period 300 \
        --statistics Sum \
        --query 'Datapoints[*].[Timestamp,Sum]' \
        --output table
}

# Main menu
case "${2:-menu}" in
    "recent")
        show_recent_logs
        ;;
    "follow")
        follow_logs
        ;;
    "search")
        if [ -z "$3" ]; then
            echo "Usage: $0 $ENVIRONMENT search <pattern>"
            echo "Example: $0 $ENVIRONMENT search 'ERROR'"
            exit 1
        fi
        search_logs "$3"
        ;;
    "metrics")
        show_metrics
        ;;
    "email")
        search_logs "Parsed Email Message"
        ;;
    "errors")
        search_logs "ERROR"
        ;;
    "menu"|*)
        echo "Available commands:"
        echo ""
        echo "  $0 $ENVIRONMENT recent     - Show recent logs (last 10 minutes)"
        echo "  $0 $ENVIRONMENT follow     - Follow logs in real-time"
        echo "  $0 $ENVIRONMENT search <pattern> - Search logs for pattern"
        echo "  $0 $ENVIRONMENT metrics    - Show function metrics"
        echo "  $0 $ENVIRONMENT email      - Show email processing logs"
        echo "  $0 $ENVIRONMENT errors     - Show error logs"
        echo ""
        echo "Examples:"
        echo "  $0 sandbox recent"
        echo "  $0 sandbox follow"
        echo "  $0 sandbox search 'messageId'"
        echo "  $0 dev errors"
        ;;
esac