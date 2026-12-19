data "aws_iam_policy_document" "optimizer_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "optimizer" {
  name                 = var.optimizer_role_name
  path                 = "/"
  description          = "Execution role for the ShaadiSe optimizer Lambda. CloudWatch Logs plus read-only event-scoped S3 snapshot access."
  assume_role_policy   = data.aws_iam_policy_document.optimizer_assume_role.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "optimizer_logging" {
  role       = aws_iam_role.optimizer.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_cloudwatch_log_group" "optimizer" {
  name              = var.optimizer_log_group_name
  retention_in_days = 14
  skip_destroy      = true
}

# Adopt resources that already exist; do not recreate them.
import {
  to = aws_iam_role.optimizer
  id = "shaadise-optimizer-lambda-role"
}

import {
  to = aws_iam_role_policy_attachment.optimizer_logging
  id = "shaadise-optimizer-lambda-role/arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

import {
  to = aws_cloudwatch_log_group.optimizer
  id = "/aws/lambda/shaadise-optimizer"
}

# Function code remains owned by Gandharva's build/deployment workflow in this stage.
data "aws_lambda_function" "optimizer" {
  function_name = var.optimizer_function_name
}
