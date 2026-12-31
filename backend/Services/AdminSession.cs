using System.Globalization;
using System.Security.Claims;
using LujProj.Data;
using LujProj.Models;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.EntityFrameworkCore;

namespace LujProj.Services;

/// <summary>The signed-in admin and what they may open.</summary>
public static class AdminSession
{
    /// <summary>Policy: the students page.</summary>
    public const string Students = "students-page";

    /// <summary>Policy: what the students page and the procedures page both need.</summary>
    public const string StudentsOrProcedures = "students-or-procedures-page";

    public const string Procedures = "procedures-page";
    public const string BaseAdmin = "base-admin";

    private const string PageClaim = "page";
    private const string BaseClaim = "base";
    private const string StampClaim = "stamp";

    public static void AddPolicies(Microsoft.AspNetCore.Authorization.AuthorizationBuilder builder) => builder
        .AddPolicy(Students, policy => policy.RequireClaim(PageClaim, AdminPages.Students))
        .AddPolicy(Procedures, policy => policy.RequireClaim(PageClaim, AdminPages.Procedures))
        .AddPolicy(StudentsOrProcedures, policy => policy.RequireClaim(PageClaim, AdminPages.Students, AdminPages.Procedures))
        .AddPolicy(BaseAdmin, policy => policy.RequireClaim(BaseClaim));

    public static Task SignInAsync(HttpContext http, Admin admin) =>
        http.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, CreatePrincipal(admin));

    /// <summary>
    /// Reads the admin again on every request, so a deleted admin, a changed permission,
    /// or a new password takes effect at once and not when the session ends.
    /// </summary>
    public static async Task ValidateAsync(CookieValidatePrincipalContext context)
    {
        var db = context.HttpContext.RequestServices.GetRequiredService<LujProjDbContext>();
        var admin = int.TryParse(context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier), CultureInfo.InvariantCulture, out var id)
            ? await db.Admins.AsNoTracking().FirstOrDefaultAsync(item => item.Id == id, context.HttpContext.RequestAborted)
            : null;
        if (admin is null || context.Principal!.FindFirstValue(StampClaim) != Stamp(admin))
        {
            context.RejectPrincipal();
            await context.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return;
        }

        context.ReplacePrincipal(CreatePrincipal(admin));
    }

    private static ClaimsPrincipal CreatePrincipal(Admin admin)
    {
        var identity = new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, admin.Id.ToString(CultureInfo.InvariantCulture)),
                new Claim(ClaimTypes.Name, admin.Username),
                new Claim(StampClaim, Stamp(admin)),
                .. admin.AllowedPages.Select(page => new Claim(PageClaim, page)),
            ],
            CookieAuthenticationDefaults.AuthenticationScheme);
        if (admin.IsBase)
        {
            identity.AddClaim(new Claim(BaseClaim, "yes"));
        }

        return new ClaimsPrincipal(identity);
    }

    /// <summary>Changes whenever the password changes.</summary>
    private static string Stamp(Admin admin) => admin.Password[^16..];
}
