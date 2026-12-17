/**
 * @param {{ exec: (cmd: string, args: string[], opts?: any) => Promise<{ stdout?: string, stderr?: string, code?: number }> }} deps
 */
export declare function makeDoc({ exec }: {
    exec: (cmd: string, args: string[], opts?: any) => Promise<{
        stdout?: string;
        stderr?: string;
        code?: number;
    }>;
}): {
    get: (name: any) => Promise<{
        value: any;
        version: any;
    }>;
    set: (name: any, value: any, version: any) => Promise<{
        version: any;
    }>;
    update: (name: any, fn: any, tries?: number) => Promise<any>;
    follow: (name: any) => Promise<{
        version: any;
    }>;
};
