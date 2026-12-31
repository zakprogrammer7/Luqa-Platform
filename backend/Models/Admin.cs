using System.ComponentModel.DataAnnotations;

namespace LujProj.Models;

/// <summary>Someone who can sign in to LUQA.</summary>
public sealed class Admin
{
    public int Id { get; set; }
    public required string Username { get; set; }

    /// <summary>A salted one-way hash, never the password itself.</summary>
    public required string Password { get; set; }

    /// <summary>The first admin: opens everything, manages the others, and cannot be deleted.</summary>
    public bool IsBase { get; set; }

    /// <summary>The pages this admin may open; see <see cref="AdminPages"/>.</summary>
    public string[] Pages { get; set; } = [];

    public IReadOnlyList<string> AllowedPages => IsBase ? AdminPages.All : Pages;
}

/// <summary>One permission for each page. The names are saved in the database, so do not rename them.</summary>
public static class AdminPages
{
    public const string Students = "students";
    public const string Procedures = "procedures";

    public static readonly string[] All =
        [Students, Procedures, "dashboard", "m365", "delegation", "workflow", "automation", "admin", "backup", "support"];
}

public sealed class SignInRequest
{
    [Required, StringLength(100)]
    public string Username { get; init; } = string.Empty;

    [Required, StringLength(256)]
    public string Password { get; init; } = string.Empty;
}

public sealed class CreateFirstAdminRequest
{
    [Required, StringLength(100)]
    public string Username { get; init; } = string.Empty;

    [Required, MinLength(8), StringLength(256)]
    public string Password { get; init; } = string.Empty;
}

public sealed class SaveAdminRequest
{
    [Required, StringLength(100)]
    public string Username { get; init; } = string.Empty;

    /// <summary>Needed for a new admin; when changing one, empty keeps the current password.</summary>
    [MinLength(8), StringLength(256)]
    public string? Password { get; init; }

    [Required, MaxLength(50)]
    public string[] Pages { get; init; } = [];
}

public sealed record AdminResponse(int Id, string Username, bool IsBase, IReadOnlyList<string> Pages)
{
    public static AdminResponse From(Admin admin) => new(admin.Id, admin.Username, admin.IsBase, admin.AllowedPages);
}
