import { CfnOutput, Stack, type StackProps } from 'aws-cdk-lib';
import { Certificate, CertificateValidation } from 'aws-cdk-lib/aws-certificatemanager';
import { HostedZone } from 'aws-cdk-lib/aws-route53';
import type { Construct } from 'constructs';

export interface WebCertStackProps extends StackProps {
  subdomain: string;
  hostedZoneId: string;
  hostedZoneName: string;
}

export class WebCertStack extends Stack {
  readonly certificateArn: string;

  constructor(scope: Construct, id: string, props: WebCertStackProps) {
    super(scope, id, props);

    const hostedZone = HostedZone.fromHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: props.hostedZoneId,
      zoneName: props.hostedZoneName,
    });

    const certificate = new Certificate(this, 'Cert', {
      domainName: props.subdomain,
      validation: CertificateValidation.fromDns(hostedZone),
    });

    this.certificateArn = certificate.certificateArn;

    new CfnOutput(this, 'CertificateArn', { value: this.certificateArn });
  }
}
