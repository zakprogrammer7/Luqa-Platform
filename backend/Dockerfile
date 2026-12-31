FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY LujProj.csproj .
RUN dotnet restore
COPY . .
RUN dotnet publish LujProj.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app .
COPY --from=build /src/Template ./Template
EXPOSE 8080
ENTRYPOINT ["dotnet", "LujProj.dll"]
