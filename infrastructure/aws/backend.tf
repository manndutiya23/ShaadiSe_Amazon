terraform {
  backend "s3" {
    bucket              = "shaadise-tfstate-962424860176-ap-south-1"
    key                 = "shaadise/terraform.tfstate"
    region              = "ap-south-1"
    allowed_account_ids = ["962424860176"]
    encrypt             = true
    use_lockfile        = true
  }
}
