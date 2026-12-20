resource "aws_s3_bucket" "application" {
  bucket        = "shaadise-app-${data.aws_caller_identity.current.account_id}-${var.aws_region}"
  force_destroy = false

  tags = {
    Project   = "ShaadiSe"
    ManagedBy = "Terraform"
    Purpose   = "Application-uploads-snapshots-exports"
  }
}

resource "aws_s3_bucket_public_access_block" "application" {
  bucket = aws_s3_bucket.application.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "application" {
  bucket = aws_s3_bucket.application.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "application" {
  bucket = aws_s3_bucket.application.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "application" {
  bucket = aws_s3_bucket.application.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "application" {
  bucket = aws_s3_bucket.application.id

  rule {
    id     = "abort-incomplete-multipart-uploads"
    status = "Enabled"

    filter {}

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  # Guest CSVs contain personal information. Expire tagged source uploads
  # after 30 days and remove their noncurrent versions after the same window.
  # Generated seating exports are private, versioned objects; keep them for 90 days.
  rule {
    id     = "expire-generated-exports"
    status = "Enabled"

    filter {
      tag {
        key   = "shaadise-kind"
        value = "generated-export"
      }
    }

    expiration {
      days = 90
    }

    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }

  rule {
    id     = "expire-guest-import-source-uploads"
    status = "Enabled"

    filter {
      tag {
        key   = "shaadise-kind"
        value = "guest-import-upload"
      }
    }

    expiration {
      days = 30
    }

    noncurrent_version_expiration {
      noncurrent_days = 30
    }
  }
}

data "aws_iam_policy_document" "application_bucket_tls" {
  statement {
    sid    = "DenyInsecureTransport"
    effect = "Deny"

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    actions = ["s3:*"]

    resources = [
      aws_s3_bucket.application.arn,
      "${aws_s3_bucket.application.arn}/*"
    ]

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "application_tls" {
  bucket = aws_s3_bucket.application.id
  policy = data.aws_iam_policy_document.application_bucket_tls.json
}


# Browser uploads CSV files directly to S3 using short-lived, signed PUT URLs.
# Restrict origins to local development until the production frontend origin is known.
resource "aws_s3_bucket_cors_configuration" "application" {
  bucket = aws_s3_bucket.application.id

  cors_rule {
    allowed_headers = ["*"]
    allowed_methods = ["PUT", "GET", "HEAD"]
    allowed_origins = var.web_allowed_origins
    expose_headers  = ["ETag", "x-amz-version-id"]
    max_age_seconds = 3000
  }
}
