using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace LujProj.Data;

public sealed class LujProjDbContextFactory : IDesignTimeDbContextFactory<LujProjDbContext>
{
    public LujProjDbContext CreateDbContext(string[] args)
    {
        var configuration = new ConfigurationBuilder()
            .SetBasePath(Directory.GetCurrentDirectory())
            .AddJsonFile("appsettings.json", optional: true)
            .AddJsonFile("appsettings.Local.json", optional: true)
            .AddEnvironmentVariables()
            .Build();
        var connectionString = configuration.GetConnectionString("PostgreSql");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException(
                "Set ConnectionStrings:PostgreSql in appsettings.Local.json or configure ConnectionStrings__PostgreSql before running Entity Framework migration commands.");
        }

        var options = new DbContextOptionsBuilder<LujProjDbContext>()
            .UseNpgsql(connectionString)
            .Options;

        return new LujProjDbContext(options);
    }
}
