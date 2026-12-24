import { Module } from '@nestjs/common';
import { AuditLogService } from './infra/services/audit-log.service';
import { SessionFingerprintService } from './infra/services/session-fingerprint.service';
import { SuperuserBootstrapService } from './infra/services/superuser-bootstrap.service';

@Module({
    providers: [
        AuditLogService,
        SessionFingerprintService,
        SuperuserBootstrapService,
    ],
    exports: [AuditLogService, SessionFingerprintService],
})
export class SharedModule {}
