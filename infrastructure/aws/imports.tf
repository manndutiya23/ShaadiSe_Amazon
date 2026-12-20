data "aws_iam_policy_document" "csv_ingestion_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "csv_ingestion" {
  name               = "shaadise-csv-ingestion-lambda-role"
  description        = "Execution role for event-scoped CSV ingestion into ShaadiSe."
  assume_role_policy = data.aws_iam_policy_document.csv_ingestion_assume_role.json

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
    Purpose   = "Guest-CSV-Ingestion"
  }
}

resource "aws_iam_role_policy_attachment" "csv_ingestion_logging" {
  role       = aws_iam_role.csv_ingestion.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_cloudwatch_log_group" "csv_ingestion" {
  name              = "/aws/lambda/shaadise-csv-ingestion"
  retention_in_days = 14
}

data "aws_iam_policy_document" "csv_ingestion_access" {
  statement {
    sid    = "ReadAndUpdateEventImportRecords"
    effect = "Allow"
    actions = [
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:Query",
      "dynamodb:UpdateItem"
    ]
    resources = [aws_dynamodb_table.application.arn]

    condition {
      test     = "ForAllValues:StringLike"
      variable = "dynamodb:LeadingKeys"
      values   = ["EVENT#*"]
    }
  }

  statement {
    sid    = "ReadUploadedGuestCsv"
    effect = "Allow"
    actions = [
      "s3:GetObject",
      "s3:GetObjectVersion"
    ]
    resources = ["${aws_s3_bucket.application.arn}/events/*/imports/*/upload.csv"]
  }

  statement {
    sid       = "WriteGuestImportResults"
    effect    = "Allow"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.application.arn}/events/*/imports/*/result.json"]
  }
}

resource "aws_iam_role_policy" "csv_ingestion_access" {
  name   = "shaadise-csv-ingestion-access"
  role   = aws_iam_role.csv_ingestion.id
  policy = data.aws_iam_policy_document.csv_ingestion_access.json
}

# The existing API deployment ZIP includes both the HTTP API entry point and
# the independently invoked CSV-ingestion handler. This is a separate Lambda
# function with a distinct role and no optimizer or Step Functions permissions.
resource "aws_lambda_function" "csv_ingestion" {
  function_name = "shaadise-csv-ingestion"
  description   = "Validates uploaded wedding guest CSV files and persists valid guests."
  role          = aws_iam_role.csv_ingestion.arn
  runtime       = "nodejs26.x"
  handler       = "csv-ingestion.handler"

  filename         = "${path.module}/dist/shaadise-api.zip"
  source_code_hash = filebase64sha256("${path.module}/dist/shaadise-api.zip")

  memory_size   = 1024
  timeout       = 120
  architectures = ["x86_64"]

  environment {
    variables = {
      NODE_ENV             = "production"
      SHAADISE_TABLE_NAME  = aws_dynamodb_table.application.name
      SHAADISE_BUCKET_NAME = aws_s3_bucket.application.bucket
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.csv_ingestion,
    aws_iam_role_policy_attachment.csv_ingestion_logging,
    aws_iam_role_policy.csv_ingestion_access
  ]

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
    Purpose   = "Guest-CSV-Ingestion"
  }
}

resource "aws_lambda_permission" "csv_ingestion_from_s3" {
  statement_id   = "AllowApplicationBucketInvokeCsvIngestion"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.csv_ingestion.function_name
  principal      = "s3.amazonaws.com"
  source_arn     = aws_s3_bucket.application.arn
  source_account = data.aws_caller_identity.current.account_id
}

# Keep this as the single notification resource for the application bucket.
# Result objects end in .json, so processing cannot recursively trigger itself.
resource "aws_s3_bucket_notification" "application_imports" {
  bucket = aws_s3_bucket.application.id

  lambda_function {
    lambda_function_arn = aws_lambda_function.csv_ingestion.arn
    events              = ["s3:ObjectCreated:Put"]
    filter_prefix       = "events/"
    filter_suffix       = "/upload.csv"
  }

  depends_on = [aws_lambda_permission.csv_ingestion_from_s3]
}
