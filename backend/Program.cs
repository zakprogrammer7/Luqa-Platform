using LujProj.Endpoints;
using LujProj.Data;
using LujProj.Models;
using LujProj.Services;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
builder.Configuration.AddJsonFile("appsettings.Local.json", optional: true, reloadOnChange: false);
builder.Configuration.AddEnvironmentVariables();

// Add services to the container.
// Learn more about configuring OpenAPI at https://aka.ms/aspnet/openapi
var connectionString = builder.Configuration.GetConnectionString("PostgreSql");
if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException(
        "Set ConnectionStrings__PostgreSql to a PostgreSQL connection string before starting the API.");
}

builder.Services.AddOpenApi();
builder.Services.AddProblemDetails();
builder.Services.AddDbContext<LujProjDbContext>(options => options.UseNpgsql(connectionString));
builder.Services.AddScoped<IDocumentGenerationService, DocumentGenerationService>();
builder.Services.AddSingleton<StudentPdfService>();
builder.Services.AddHttpClient();
builder.Services.AddScoped<AssignmentImportService>();

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(options =>
    {
        options.Cookie.Name = "luqa-session";
        options.Cookie.HttpOnly = true;
        options.Cookie.SameSite = SameSiteMode.Strict;
        options.ExpireTimeSpan = TimeSpan.FromHours(12);
        options.SlidingExpiration = true;
        // This is an API: answer with a status, not with a redirect to a page.
        options.Events.OnRedirectToLogin = context =>
        {
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            return Task.CompletedTask;
        };
        options.Events.OnRedirectToAccessDenied = context =>
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            return Task.CompletedTask;
        };
        options.Events.OnValidatePrincipal = AdminSession.ValidateAsync;
    });
// Every endpoint needs a signed-in admin unless it says otherwise.
AdminSession.AddPolicies(builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build()));
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddFixedWindowLimiter(AuthEndpoints.SignInLimit, limiter =>
    {
        limiter.PermitLimit = 10;
        limiter.Window = TimeSpan.FromMinutes(1);
    });
});

builder.Services.AddHttpClient("PortfolioDrive", client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });

var app = builder.Build();

// Adds new tables to an existing database; the students in it stay as they are.
using (var scope = app.Services.CreateScope())
{
    scope.ServiceProvider.GetRequiredService<LujProjDbContext>().Database.Migrate();
}

// Configure the HTTP request pipeline.
app.UseExceptionHandler();
app.UseStatusCodePages();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

app.UseHttpsRedirection();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

app.MapAuthEndpoints();
app.MapDriveSettingsEndpoints();
app.MapStudentWorkEndpoints();
app.MapAdminEndpoints();
app.MapDbBackupEndpoints();
app.MapDocumentEndpoints();
app.MapStudentEndpoints();
app.MapFileEndpoints();
app.MapTaskEndpoints();
app.MapProcedureEndpoints();
app.MapAssignmentImportEndpoints();

app.Run();
