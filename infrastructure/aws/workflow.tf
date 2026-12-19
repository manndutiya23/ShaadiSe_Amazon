data "aws_iam_policy_document" "optimizer_snapshot_read" {
  statement {
    sid       = "ReadEventScopedOptimizationSnapshots"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:GetObjectVersion"]
    resources = ["${aws_s3_bucket.application.arn}/events/*/snapshots/*"]
  }
}

# The optimizer role remains read-only: it can retrieve immutable input
# snapshots but cannot list, write, overwrite, or delete application data.
resource "aws_iam_role_policy" "optimizer_snapshot_read" {
  name   = "shaadise-optimizer-snapshot-read"
  role   = aws_iam_role.optimizer.id
  policy = data.aws_iam_policy_document.optimizer_snapshot_read.json
}

data "aws_iam_policy_document" "optimization_workflow_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["states.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }

    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values = [
        "arn:${data.aws_partition.current.partition}:states:${var.aws_region}:${data.aws_caller_identity.current.account_id}:stateMachine:shaadise-optimization-workflow"
      ]
    }
  }
}

resource "aws_iam_role" "optimization_workflow" {
  name               = "shaadise-optimization-workflow-role"
  description        = "Allows Step Functions to invoke the optimizer Lambda and deliver execution logs."
  assume_role_policy = data.aws_iam_policy_document.optimization_workflow_assume_role.json

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
    Purpose   = "Optimization-orchestration"
  }
}

data "aws_iam_policy_document" "optimization_workflow_permissions" {
  statement {
    sid       = "InvokeOptimizer"
    effect    = "Allow"
    actions   = ["lambda:InvokeFunction"]
    resources = [data.aws_lambda_function.optimizer.arn]
  }

  statement {
    sid    = "DeliverWorkflowLogs"
    effect = "Allow"
    actions = [
      "logs:CreateLogDelivery",
      "logs:GetLogDelivery",
      "logs:UpdateLogDelivery",
      "logs:DeleteLogDelivery",
      "logs:ListLogDeliveries",
      "logs:PutResourcePolicy",
      "logs:DescribeResourcePolicies",
      "logs:DescribeLogGroups"
    ]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "optimization_workflow_permissions" {
  name   = "shaadise-optimization-workflow-permissions"
  role   = aws_iam_role.optimization_workflow.id
  policy = data.aws_iam_policy_document.optimization_workflow_permissions.json
}

resource "aws_cloudwatch_log_group" "optimization_workflow" {
  name              = "/aws/vendedlogs/states/shaadise-optimization-workflow"
  retention_in_days = 14

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
    Purpose   = "Optimization-workflow-logs"
  }
}

locals {
  optimization_workflow_definition = jsonencode({
    Comment = "Load and verify an event-scoped S3 snapshot, then request an optimizer proposal."
    StartAt = "RunOptimizer"
    States = {
      RunOptimizer = {
        Type     = "Task"
        Resource = "arn:${data.aws_partition.current.partition}:states:::lambda:invoke"
        Parameters = {
          FunctionName = data.aws_lambda_function.optimizer.arn
          "Payload.$" = "$"
        }
        ResultSelector = {
          "result.$" = "$.Payload"
        }
        ResultPath     = "$.optimizer"
        TimeoutSeconds = 60
        Retry = [
          {
            ErrorEquals = [
              "Lambda.ServiceException",
              "Lambda.AWSLambdaException",
              "Lambda.SdkClientException",
              "Lambda.TooManyRequestsException",
              "Lambda.ClientExecutionTimeoutException",
              "Lambda.Unknown",
              "Sandbox.Timedout",
              "SnapshotLoadFailure"
            ]
            IntervalSeconds = 2
            MaxAttempts     = 3
            BackoffRate     = 2
          },
          {
            ErrorEquals     = ["OptimizerFailure"]
            IntervalSeconds = 2
            MaxAttempts     = 1
            BackoffRate     = 2
          }
        ]
        Catch = [
          {
            ErrorEquals = ["InvalidOptimizationRequest"]
            ResultPath  = "$.error"
            Next        = "InvalidInput"
          },
          {
            ErrorEquals = ["States.ALL"]
            ResultPath  = "$.error"
            Next        = "Failed"
          }
        ]
        Next = "ReturnResult"
      }
      ReturnResult = {
        Type       = "Pass"
        InputPath  = "$.optimizer.result"
        OutputPath = "$"
        End        = true
      }
      InvalidInput = {
        Type  = "Fail"
        Error = "InvalidOptimizationRequest"
        Cause = "The execution input or referenced snapshot is invalid."
      }
      Failed = {
        Type  = "Fail"
        Error = "OptimizationWorkflowFailed"
        Cause = "The optimizer workflow failed. Inspect the execution logs using the execution ARN."
      }
    }
  })
}

resource "aws_sfn_state_machine" "optimization" {
  name       = "shaadise-optimization-workflow"
  type       = "STANDARD"
  role_arn   = aws_iam_role.optimization_workflow.arn
  definition = local.optimization_workflow_definition

  logging_configuration {
    log_destination        = "${aws_cloudwatch_log_group.optimization_workflow.arn}:*"
    include_execution_data = false
    level                  = "ALL"
  }

  depends_on = [
    aws_iam_role_policy.optimization_workflow_permissions,
    aws_cloudwatch_log_group.optimization_workflow
  ]

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
    Purpose   = "Optimization-orchestration"
  }
}
