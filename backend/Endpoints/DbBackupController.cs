using System.Diagnostics;
using Npgsql;

namespace LujProj.Endpoints;

public static class DbBackupEndpoints
{
    public static IEndpointRouteBuilder MapDbBackupEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var admins = endpoints.MapGroup("/api/db").WithTags("Backups");

        admins.MapGet("backup", BackupAsync);
        admins.MapPost("restore", RestoreAsync)
            .DisableAntiforgery(); // مهم لـ IFormFile في Minimal APIs مع الكوكيز

        return endpoints;
    }

    private static NpgsqlConnectionStringBuilder GetConnBuilder(IConfiguration config)
    {
        var cs = config.GetConnectionString("PostgreSql")
            ?? throw new InvalidOperationException("Missing ConnectionStrings:PostgreSql");
        return new NpgsqlConnectionStringBuilder(cs);
    }

    private static async Task<IResult> BackupAsync(IConfiguration config)
    {
        var db = GetConnBuilder(config);
        var fileName = $"{db.Database}_{DateTime.UtcNow:yyyy-MM-dd_HHmm}.sql";

        var psi = new ProcessStartInfo
        {
            FileName = "pg_dump",
            Arguments = $"-h {db.Host} -p {db.Port} -U {db.Username} -d {db.Database} --no-owner --no-privileges",
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false
        };
        psi.Environment["PGPASSWORD"] = db.Password;

        using var process = Process.Start(psi);
        if (process is null)
            return Results.Problem("Failed to start pg_dump.", statusCode: 500);

        var ms = new MemoryStream();
        await process.StandardOutput.BaseStream.CopyToAsync(ms);
        var error = await process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync();

        if (process.ExitCode != 0)
            return Results.Problem($"Backup failed: {error}", statusCode: 500);

        ms.Position = 0;
        return Results.File(ms, "application/sql", fileName);
    }

    // private static async Task<IResult> RestoreAsync(IFormFile? file, IConfiguration config)
    // {
    //     const long maxBytes = 1024L * 1024 * 500; // 500MB

    //     if (file is null || file.Length == 0)
    //         return Results.BadRequest("No file uploaded.");

    //     if (file.Length > maxBytes)
    //         return Results.BadRequest("File exceeds 500MB limit.");

    //     var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
    //     if (ext is not (".sql" or ".dump" or ".backup"))
    //         return Results.BadRequest("Only .sql, .dump, or .backup files are allowed.");

    //     var db = GetConnBuilder(config);
    //     var tempPath = Path.Combine(Path.GetTempPath(), $"restore_{Guid.NewGuid()}{ext}");

    //     try
    //     {
    //         await using (var fs = File.Create(tempPath))
    //         {
    //             await file.CopyToAsync(fs);
    //         }

    //         var resetCmd = $"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{db.Database}' AND pid <> pg_backend_pid();";
    //         await RunPgToolAsync("psql", $"-h {db.Host} -p {db.Port} -U {db.Username} -d postgres -c \"{resetCmd}\"", db.Password);
    //         await RunPgToolAsync("psql", $"-h {db.Host} -p {db.Port} -U {db.Username} -d postgres -c \"DROP DATABASE IF EXISTS \\\"{db.Database}\\\"; CREATE DATABASE \\\"{db.Database}\\\";\"", db.Password);

    //         if (ext == ".sql")
    //         {
    //             await RunPgToolAsync("psql", $"-h {db.Host} -p {db.Port} -U {db.Username} -d {db.Database} -f \"{tempPath}\"", db.Password);
    //         }
    //         else
    //         {
    //             await RunPgToolAsync("pg_restore", $"-h {db.Host} -p {db.Port} -U {db.Username} -d {db.Database} --no-owner --no-privileges \"{tempPath}\"", db.Password);
    //         }














    //         return Results.Ok("Database restored successfully.");
    //     }
    //     catch (Exception ex)
    //     {
    //         return Results.Problem(ex.Message, statusCode: 500);
    //     }
    //     finally
    //     {
    //         if (File.Exists(tempPath))
    //             File.Delete(tempPath);
    //     }
    // }

    // private static async Task RunPgToolAsync(string tool, string args, string? password)
    // {
    //     var psi = new ProcessStartInfo
    //     {
    //         FileName = tool,
    //         Arguments = args,
    //         RedirectStandardOutput = true,
    //         RedirectStandardError = true,
    //         UseShellExecute = false
    //     };
    //     if (password is not null)
    //         psi.Environment["PGPASSWORD"] = password;

    //     using var process = Process.Start(psi) ?? throw new InvalidOperationException($"Failed to start {tool}");
    //     var stderr = await process.StandardError.ReadToEndAsync();
    //     await process.WaitForExitAsync();

    //     if (process.ExitCode != 0)
    //         throw new Exception($"{tool} failed: {stderr}");
    // }

private static async Task<IResult> RestoreAsync(IFormFile? file, IConfiguration config)
    {
        const long maxBytes = 1024L * 1024 * 500; // 500MB

        if (file is null || file.Length == 0)
            return Results.BadRequest("No file uploaded.");

        if (file.Length > maxBytes)
            return Results.BadRequest("File exceeds 500MB limit.");

        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (ext is not (".sql" or ".dump" or ".backup"))
            return Results.BadRequest("Only .sql, .dump, or .backup files are allowed.");

        var db = GetConnBuilder(config);
        var tempPath = Path.Combine(Path.GetTempPath(), $"restore_{Guid.NewGuid()}{ext}");

        try
        {
            await using (var fs = File.Create(tempPath))
            {
                await file.CopyToAsync(fs);
            }

 NpgsqlConnection.ClearAllPools();

            var resetSchemaSql =
                "DROP SCHEMA IF EXISTS public CASCADE; " +
                "CREATE SCHEMA public; " +
                "GRANT ALL ON SCHEMA public TO CURRENT_USER; " +
                "GRANT ALL ON SCHEMA public TO public;";

            await RunPgToolAsync(
                "psql",
                $"-h {db.Host} -p {db.Port} -U {db.Username} -d {db.Database} -v ON_ERROR_STOP=1 -c \"{resetSchemaSql}\"",
                db.Password);

            if (ext == ".sql")
            {
                await RunPgToolAsync(
                    "psql",
                    $"-h {db.Host} -p {db.Port} -U {db.Username} -d {db.Database} -v ON_ERROR_STOP=1 -f \"{tempPath}\"",
                    db.Password);
            }
            else
            {
                await RunPgToolAsync(
                    "pg_restore",
                    $"-h {db.Host} -p {db.Port} -U {db.Username} -d {db.Database} --no-owner --no-privileges \"{tempPath}\"",
                    db.Password);
            }

             NpgsqlConnection.ClearAllPools();


            return Results.Ok("Database restored successfully.");
        }
        catch (Exception ex)
        {
            return Results.Problem(ex.Message, statusCode: 500);
        }
        finally
        {
            if (File.Exists(tempPath))
                File.Delete(tempPath);
        }
    }

    private static async Task RunPgToolAsync(string tool, string args, string? password)
    {
        var psi = new ProcessStartInfo
        {
            FileName = tool,
            Arguments = args,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false
        };
        if (password is not null)
            psi.Environment["PGPASSWORD"] = password;

        using var process = Process.Start(psi) ?? throw new InvalidOperationException($"Failed to start {tool}");
        var stderr = await process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync();

        if (process.ExitCode != 0)
            throw new Exception($"{tool} failed: {stderr}");
    }

}
