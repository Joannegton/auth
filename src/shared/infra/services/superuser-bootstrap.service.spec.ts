import { SuperuserBootstrapService } from './superuser-bootstrap.service';

describe('SuperuserBootstrapService', () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
        process.env = { ...originalEnv };
        jest.restoreAllMocks();
    });

    function makeService(queryImpl: jest.Mock) {
        const dataSource = { query: queryImpl } as any;
        return new SuperuserBootstrapService(dataSource);
    }

    it('é no-op sem as variáveis de ambiente', async () => {
        delete process.env.AUTH_SUPERUSER_EMAIL;
        delete process.env.AUTH_SUPERUSER_PASSWORD;
        const query = jest.fn();
        await makeService(query).onModuleInit();
        expect(query).not.toHaveBeenCalled();
    });

    it('não cria com senha fraca', async () => {
        process.env.AUTH_SUPERUSER_EMAIL = 'admin@example.com';
        process.env.AUTH_SUPERUSER_PASSWORD = 'fraca';
        const query = jest.fn();
        await makeService(query).onModuleInit();
        expect(query).not.toHaveBeenCalled();
    });

    it('cria usuário OWNER quando não existe', async () => {
        process.env.AUTH_SUPERUSER_EMAIL = 'Admin@Example.com';
        process.env.AUTH_SUPERUSER_PASSWORD = 'SenhaForte1!';
        const query = jest
            .fn()
            .mockResolvedValueOnce([{ id: 'service-uuid' }]) // services
            .mockResolvedValueOnce([{ id: 'role-uuid' }]) // roles
            .mockResolvedValueOnce([]) // users (não existe)
            .mockResolvedValueOnce([{ id: 'user-uuid' }]) // insert users
            .mockResolvedValueOnce([]); // insert user_roles
        await makeService(query).onModuleInit();

        const insertUser = query.mock.calls[3];
        expect(insertUser[0]).toContain('INSERT INTO users');
        expect(insertUser[1][1]).toBe('admin@example.com');
        // senha gravada é hash bcrypt, nunca o texto puro
        expect(insertUser[1][3]).toMatch(/^\$2[aby]\$/);
        expect(insertUser[1][3]).not.toContain('SenhaForte1!');

        const insertRole = query.mock.calls[4];
        expect(insertRole[0]).toContain('INSERT INTO user_roles');
        expect(insertRole[1][3]).toBe(1); // OWNER id_num
    });

    it('usuário existente: não recria nem troca a senha, só garante OWNER', async () => {
        process.env.AUTH_SUPERUSER_EMAIL = 'admin@example.com';
        process.env.AUTH_SUPERUSER_PASSWORD = 'SenhaForte1!';
        const query = jest
            .fn()
            .mockResolvedValueOnce([{ id: 'service-uuid' }])
            .mockResolvedValueOnce([{ id: 'role-uuid' }])
            .mockResolvedValueOnce([{ id: 'user-uuid' }]) // já existe
            .mockResolvedValueOnce([]); // insert user_roles
        await makeService(query).onModuleInit();

        const sqls = query.mock.calls.map((c) => c[0] as string);
        expect(sqls.some((s) => s.includes('INSERT INTO users'))).toBe(false);
        expect(sqls.some((s) => s.includes('INSERT INTO user_roles'))).toBe(
            true,
        );
    });
});
