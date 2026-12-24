import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import * as bcrypt from 'bcrypt';

/**
 * Bootstrap do superusuário (primeiro OWNER) a partir do ambiente.
 *
 * Problema: o registro público só cria CLIENT e OWNER só é criado por
 * outro OWNER — num banco novo ninguém consegue logar no Auth Admin.
 *
 * Com AUTH_SUPERUSER_EMAIL + AUTH_SUPERUSER_PASSWORD definidos, no
 * startup este serviço garante (idempotente):
 *   1. usuário com esse e-mail vinculado ao serviço `auth-service`
 *      (criado com hash bcrypt se ainda não existir);
 *   2. role OWNER (id_num = 1, a mais alta) atribuída a ele.
 *
 * Sem as variáveis, é no-op. A senha nunca é logada. Se o usuário já
 * existir, a senha NÃO é sobrescrita — trocar a variável não reseta a
 * senha de um superusuário já criado (use o fluxo de reset para isso).
 */
@Injectable()
export class SuperuserBootstrapService implements OnModuleInit {
    private readonly logger = new Logger(SuperuserBootstrapService.name);

    /** Role mais alta do sistema (ver migration UpdateRolesToIncludeOwner). */
    private static readonly OWNER_ROLE_ID_NUM = 1;
    private static readonly AUTH_SERVICE_NAME = 'auth-service';

    constructor(private readonly dataSource: DataSource) {}

    async onModuleInit(): Promise<void> {
        const email = process.env.AUTH_SUPERUSER_EMAIL?.trim().toLowerCase();
        const password = process.env.AUTH_SUPERUSER_PASSWORD;

        if (!email || !password) {
            this.logger.log(
                'AUTH_SUPERUSER_EMAIL/AUTH_SUPERUSER_PASSWORD não definidos; bootstrap do superusuário ignorado.',
            );
            return;
        }

        if (!this.isStrongPassword(password)) {
            this.logger.error(
                'AUTH_SUPERUSER_PASSWORD fora da política de senhas (8-128 caracteres, maiúscula, minúscula, número e especial, sem espaços); superusuário NÃO criado.',
            );
            return;
        }

        try {
            await this.ensureSuperuser(email, password);
        } catch (err) {
            // Não derruba a aplicação por causa do bootstrap, mas deixa
            // o erro visível no log (sem expor a senha).
            this.logger.error(
                `Falha no bootstrap do superusuário: ${(err as Error).message}`,
            );
        }
    }

    private isStrongPassword(password: string): boolean {
        return (
            password.length >= 8 &&
            password.length <= 128 &&
            /[a-z]/.test(password) &&
            /[A-Z]/.test(password) &&
            /\d/.test(password) &&
            /[^A-Za-z0-9]/.test(password) &&
            !/\s/.test(password)
        );
    }

    private async ensureSuperuser(
        email: string,
        password: string,
    ): Promise<void> {
        const services = await this.dataSource.query(
            'SELECT id FROM services WHERE name = $1',
            [SuperuserBootstrapService.AUTH_SERVICE_NAME],
        );
        if (services.length === 0) {
            this.logger.warn(
                'Serviço auth-service não encontrado (migrations rodaram?); bootstrap do superusuário ignorado.',
            );
            return;
        }
        const serviceId: string = services[0].id;

        const roles = await this.dataSource.query(
            'SELECT id FROM roles WHERE id_num = $1',
            [SuperuserBootstrapService.OWNER_ROLE_ID_NUM],
        );
        if (roles.length === 0) {
            this.logger.warn(
                'Role OWNER (id_num=1) não encontrada (migrations rodaram?); bootstrap do superusuário ignorado.',
            );
            return;
        }
        const ownerRoleId: string = roles[0].id;

        const existing = await this.dataSource.query(
            'SELECT id FROM users WHERE email = $1 AND service_id = $2',
            [email, serviceId],
        );

        let userId: string;
        if (existing.length > 0) {
            userId = existing[0].id;
            this.logger.log(
                'Superusuário já existe; garantindo role OWNER (senha não alterada).',
            );
        } else {
            const passwordHash = await bcrypt.hash(password, 10);
            const inserted = await this.dataSource.query(
                `INSERT INTO users (id, email, name, password, provider, service_id, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, 'local', $5, now(), now())
                 ON CONFLICT (email, service_id) DO NOTHING
                 RETURNING id`,
                [uuidv7(), email, 'Superuser', passwordHash, serviceId],
            );
            if (inserted.length > 0) {
                userId = inserted[0].id;
                this.logger.log('Superusuário criado a partir do ambiente.');
            } else {
                // Corrida com outra instância: busca o registro criado.
                const raced = await this.dataSource.query(
                    'SELECT id FROM users WHERE email = $1 AND service_id = $2',
                    [email, serviceId],
                );
                userId = raced[0].id;
            }
        }

        await this.dataSource.query(
            `INSERT INTO user_roles (id, user_id, role_id, role_id_num, service_id, assigned_at, created_at)
             VALUES ($1, $2, $3, $4, $5, now(), now())
             ON CONFLICT (user_id, role_id, service_id) DO NOTHING`,
            [
                uuidv7(),
                userId,
                ownerRoleId,
                SuperuserBootstrapService.OWNER_ROLE_ID_NUM,
                serviceId,
            ],
        );
        this.logger.log('Bootstrap do superusuário concluído (OWNER).');
    }
}
