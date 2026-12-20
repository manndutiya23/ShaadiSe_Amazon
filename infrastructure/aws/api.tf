data "aws_iam_policy_document" "api_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "api" {
  name                 = "shaadise-api-lambda-role"
  description          = "Execution role for the ShaadiSe Node application API."
  assume_role_policy   = data.aws_iam_policy_document.api_assume_role.json
  max_session_duration = 3600
}

# The API owns event authorization, snapshot creation, optimization execution
# tracking and proposal persistence. Permissions are restricted to this app's
# DynamoDB table, event snapshot namespace and optimization state machine.
data "aws_iam_policy_document" "api_application_access" {
  statement {
    sid       = "ReadAndWriteApplicationRecords"
    effect    = "Allow"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:DeleteItem", "dynamodb:ConditionCheckItem", "dynamodb:TransactWriteItems"]
    resources = [aws_dynamodb_table.application.arn]
  }

  statement {
    sid       = "ReadAndWriteEventSnapshots"
    effect    = "Allow"
    actions   = ["s3:PutObject", "s3:GetObject", "s3:GetObjectVersion"]
    resources = ["${aws_s3_bucket.application.arn}/events/*/snapshots/*"]
  }

  statement {
    sid       = "CreateGuestCsvUploadTargets"
    effect    = "Allow"
    actions   = ["s3:PutObject", "s3:PutObjectTagging"]
    resources = ["${aws_s3_bucket.application.arn}/events/*/imports/*/upload.csv"]
  }

  statement {
    sid       = "ReadGuestImportResults"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.application.arn}/events/*/imports/*/result.json"]
  }

  statement {
    sid       = "WriteGeneratedExports"
    effect    = "Allow"
    actions   = ["s3:PutObject", "s3:PutObjectTagging"]
    resources = ["${aws_s3_bucket.application.arn}/events/*/exports/*"]
  }

  statement {
    sid       = "ReadGeneratedExports"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:GetObjectVersion"]
    resources = ["${aws_s3_bucket.application.arn}/events/*/exports/*"]
  }

  statement {
    sid       = "StartOptimizationWorkflow"
    effect    = "Allow"
    actions   = ["states:StartExecution"]
    resources = [aws_sfn_state_machine.optimization.arn]
  }

  statement {
    sid       = "ReadOptimizationExecutionStatus"
    effect    = "Allow"
    actions   = ["states:DescribeExecution"]
    resources = ["${replace(aws_sfn_state_machine.optimization.arn, ":stateMachine:", ":execution:")}:*"]
  }
  statement {
    sid    = "ManageCoordinatorInvitations"
    effect = "Allow"
    actions = ["cognito-idp:AdminCreateUser", "cognito-idp:AdminGetUser"]
    resources = [aws_cognito_user_pool.owners.arn]
  }
}

resource "aws_iam_role_policy" "api_application_access" {
  name   = "shaadise-api-application-access"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api_application_access.json
}

resource "aws_iam_role_policy_attachment" "api_logging" {
  role       = aws_iam_role.api.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/shaadise-api"
  retention_in_days = 14
}

resource "aws_lambda_function" "api" {
  function_name = "shaadise-api"
  description   = "ShaadiSe Node.js Hono application API."
  role          = aws_iam_role.api.arn
  runtime       = "nodejs26.x"
  handler       = "lambda.handler"

  filename         = "${path.module}/dist/shaadise-api.zip"
  source_code_hash = filebase64sha256("${path.module}/dist/shaadise-api.zip")

  memory_size   = 512
  timeout       = 25
  architectures = ["x86_64"]

  environment {
    variables = {
      NODE_ENV             = "production"
      SHAADISE_TABLE_NAME  = aws_dynamodb_table.application.name
      SHAADISE_BUCKET_NAME = aws_s3_bucket.application.bucket
      SHAADISE_IMPORT_UPLOAD_URL_TTL_SECONDS = "600"
      SHAADISE_GUEST_LOOKUP_TTL_DAYS          = "365"
      COGNITO_USER_POOL_ID                    = aws_cognito_user_pool.owners.id
      SHAADISE_OPTIMIZATION_STATE_MACHINE_ARN = aws_sfn_state_machine.optimization.arn
      GROQ_API_KEY                           = var.groq_api_key
      GROQ_MODEL_ID                          = var.groq_model_id
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.api,
    aws_iam_role_policy_attachment.api_logging,
    aws_iam_role_policy.api_application_access
  ]

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
    Purpose   = "Application-API"
  }
}

resource "aws_cloudwatch_log_group" "api_access" {
  name              = "/aws/apigateway/shaadise-http-api"
  retention_in_days = 14
}

resource "aws_apigatewayv2_api" "http" {
  name          = "shaadise-http-api"
  protocol_type = "HTTP"

  cors_configuration {
    allow_credentials = false
    allow_headers     = ["authorization", "content-type", "x-request-id", "idempotency-key"]
    allow_methods     = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
    allow_origins     = var.web_allowed_origins
    max_age           = 300
  }

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
    Purpose   = "Application-HTTPS-API"
  }
}

resource "aws_apigatewayv2_integration" "api" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_method     = "POST"
  integration_uri        = aws_lambda_function.api.invoke_arn
  payload_format_version = "2.0"
  timeout_milliseconds   = 29000
}

resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.http.id
  name             = "shaadise-cognito-jwt"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    audience = [aws_cognito_user_pool_client.web.id]
    issuer   = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.owners.id}"
  }
}

# Public liveness and one narrowly scoped guest-lookup route. The guest
# routes use unguessable per-invitation credentials and do not expose event data.
# All other application routes require a valid Cognito JWT.
resource "aws_apigatewayv2_route" "health" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "GET /health"
  target    = "integrations/${aws_apigatewayv2_integration.api.id}"
}


resource "aws_apigatewayv2_route" "guest_lookup_post" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "POST /guest-lookup"
  authorization_type = "NONE"
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_apigatewayv2_route" "root" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "ANY /"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_apigatewayv2_route" "application" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "ANY /{proxy+}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
}

# CORS preflight. Browsers send OPTIONS without the Authorization header, so the
# JWT-protected ANY routes above answered every preflight with 401 and the
# browser blocked the real request. These more specific OPTIONS routes carry no
# authorizer; the API's cors_configuration answers the preflight, and every
# non-OPTIONS request still needs a valid Cognito JWT.
resource "aws_apigatewayv2_route" "preflight_root" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "OPTIONS /"
  authorization_type = "NONE"
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_apigatewayv2_route" "preflight_proxy" {
  api_id             = aws_apigatewayv2_api.http.id
  route_key          = "OPTIONS /{proxy+}"
  authorization_type = "NONE"
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = 100
    throttling_rate_limit  = 50
  }

  # Per-route abuse controls for public, high-entropy guest invitation lookups.
  # Cognito JWT remains required everywhere else.
  route_settings {
    route_key              = "POST /guest-lookup"
    throttling_burst_limit = 20
    throttling_rate_limit  = 5
  }

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.api_access.arn
    format = jsonencode({
      requestId     = "$context.requestId"
      requestTime   = "$context.requestTime"
      routeKey      = "$context.routeKey"
      status        = "$context.status"
      responseBytes = "$context.responseLength"
    })
  }

  # Route settings can only be applied after API Gateway knows the route key.
  depends_on = [aws_apigatewayv2_route.guest_lookup_post]
}

resource "aws_lambda_permission" "api_gateway" {
  statement_id  = "AllowHttpApiInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}
